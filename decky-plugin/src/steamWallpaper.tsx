// A read-only consumer attached through the pinned public Decky router API.
import {WallpaperPlayers,type WallpaperVideoFrame} from './wallpaperPlayers';
import {installWallpaperRouteFallback} from './wallpaperRouteFallback';
import {WallpaperForeground} from './wallpaperForeground';
import type {MirrorClient} from './mirrorClient';
import {wallpaperEntranceMs,type WallpaperEntrance} from './wallpaperEntrance';
export interface WallpaperSelection {appId:string;name:string;}
export function selectionFromElement(element:any):WallpaperSelection|null {
  // A child can still have the previous React commit after its card was reused.
  // Prefer the nearest explicit ID in this route before consulting React.
  for(let node=element,depth=0;node&&depth<12;node=node.parentElement,depth++){
    if(node.hasAttribute?.('data-ymcc-wallpaper-route'))break;
    const explicit=node.getAttribute?.('data-appid');
    if(explicit!=null)return /^(?!0+$)\d{1,20}$/.test(explicit)?{appId:explicit,name:''}:null;
  }
  for(let node=element,depth=0;node&&depth<12;node=node.parentElement,depth++){
    if(node.hasAttribute?.('data-ymcc-wallpaper-route'))break;
    const fiberKey=Object.keys(node).find(key=>key.startsWith('__reactFiber$'));
    for(let fiber=fiberKey?node[fiberKey]:null,n=0;fiber&&n<20;fiber=fiber.return,n++){
      const props=fiber.memoizedProps;if(!props||typeof props!=='object')continue;
      const app=props.overview||props.appOverview||props.app;
      const raw=app?.appid??props.appid??props.appId;
      if((typeof raw==='number'&&Number.isSafeInteger(raw)||typeof raw==='string')&&/^(?!0+$)\d{1,20}$/.test(String(raw)))return {appId:String(raw),name:typeof app?.display_name==='string'?app.display_name:''};
    }
  }return null;
}
export function wallpaperClasses(modules:any,decky4=false):{home?:string;homeImages?:string;homeRoot?:string;detail?:string;detailImages?:string}{
  // Decky exposes its loaded Webpack exports as a Map; old adapters used a record.
  const exports=modules&&typeof modules.values==='function'?[...modules.values()]:Object.values(modules||{});
  const values:any[]=[];const seen=new Set<any>();for(const item of exports){try{for(const candidate of [item,item?.default])if(candidate&&typeof candidate==='object'&&!seen.has(candidate)){seen.add(candidate);values.push(candidate);}}catch{}}
  const home=values.filter(value=>typeof value.RecentGamesBackgroundContainer==='string'&&typeof value.RecentGamesBackgroundImages==='string');
  const detail=values.filter(value=>typeof value.HeaderBackgroundImage==='string'&&typeof value.ImgSrc==='string'&&typeof value.TopCapsule==='string');
  // Steam 1797451042 dropped these exports from Decky 4's module map.
  // Exact route-local selectors shared with Art Hero and YMCC Game Details.
  // Never pick a fallback when multiple exports compete.
  if(decky4&&home.length===0)home.push({RecentGamesBackgroundContainer:'Ii-H-52Dzjw-',RecentGamesBackgroundImages:'PNqI-7IfIqw-',RecentGamesContainer:'l3JGrIrMK00-'});
  if(decky4&&detail.length===0)detail.push({HeaderBackgroundImage:'rzNYjeGJ-u8-',ImgSrc:'oAbYPcN6xMk-'});
  const safe=(value:any)=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(value)?value:undefined;
  return {home:home.length===1?safe(home[0].RecentGamesBackgroundContainer):undefined,homeImages:home.length===1?safe(home[0].RecentGamesBackgroundImages):undefined,homeRoot:home.length===1?safe(home[0].RecentGamesContainer):undefined,detail:detail.length===1?safe(detail[0].HeaderBackgroundImage):undefined,detailImages:detail.length===1?safe(detail[0].ImgSrc):undefined};
}
const imageIdentity=(entry:any)=>entry?.kind==='image'?JSON.stringify([entry.assetId,entry.revision,entry.bindingRevision,entry.url]):null;
// Only the opaque native cache ID, never the source URL or bearer token.
const mediaTraceIdentity=(entry:WallpaperVideoFrame['entry']):{mediaId?:string;bindingRevision?:number}=>{
  const match=/^http:\/\/127\.0\.0\.1:\d+\/asset\/([a-f0-9]{32})\.(mp4|webm|jpg|png|webp|bmp|ico)\?token=[a-f0-9]+$/.exec(entry.url);
  if(!match||match[1]!==entry.assetId)return {};
  const video=match[2]==='mp4'||match[2]==='webm';
  if(entry.kind!==(video?'video':'image'))return {};
  const revision=entry.bindingRevision;
  return {mediaId:match[1],...(Number.isSafeInteger(revision)&&revision>=0?{bindingRevision:revision}:{})};
};
export function installSteamWallpaper({host,react:React,reactDom,ui,routerHook,client,entrance='fade',mountHealth}:{host:any;react:any;reactDom?:any;ui?:any;routerHook:any;client:MirrorClient;entrance?:WallpaperEntrance;mountHealth?:{missing?:()=>boolean;unmounted?:()=>boolean;reconcileMain?:()=>void}}):()=>void {
  // Event-only diagnostics: bounded history, no source URLs/tokens and no timer.
  const traceNow=()=>globalThis.performance?.now?.()??Date.now(),traceStarted=traceNow();
  const ordinary={count:0,limit:96,end:'trace-limit'},failures={count:0,limit:8,end:'failure-trace-limit'},
    foregroundLosses={count:0,limit:16,end:'foreground-loss-trace-limit'},
    recoveries={count:0,limit:16,end:'recovery-trace-limit'},wakeReceipts={count:0,limit:16,end:'wake-receipt-trace-limit'},
    wakeFrameReceipts={count:0,limit:16,end:'wake-first-frame-trace-limit'},
    fallbackReceipts={count:0,limit:16,end:'video-fallback-trace-limit'},
    foregroundRecoveryProbes={count:0,limit:16,end:'foreground-recovery-probe-trace-limit'},
    foregroundRecoveryReceipts={count:0,limit:16,end:'foreground-recovery-trace-limit'},
    foregroundVideoReceipts={count:0,limit:16,end:'foreground-recovery-video-trace-limit'},
    preparationReceipts={count:0,limit:24,end:'video-preparation-trace-limit'};
  // Foreground checks can fill their lane without hiding the actual outcome.
  // On the next hint after five minutes, renew both budgets without a timer.
  const recoveryTraceWindowMs=5*60_000;
  let foregroundTraceWindow=traceStarted,fallbackTraceWindow=traceStarted,preparationTraceWindow=traceStarted,wakeTraceWindow=traceStarted;
  const trace=(stage:string,detail:Record<string,unknown>={})=>{
    // Card changes cannot exhaust the foreground-loss or wake receipt lanes.
    const lane=stage==='background'?foregroundLosses:stage==='playback-failed'?failures:stage==='video-recovery'?recoveries:stage==='video-recovery-ready'?wakeReceipts:
      stage==='video-recovery-first-frame'?wakeFrameReceipts:
      stage==='foreground-recovery-recheck'||stage==='foreground-recovery-skipped'?foregroundRecoveryProbes:
      stage.startsWith('video-fallback-')?fallbackReceipts:stage==='video-preparing'?preparationReceipts:
      stage.startsWith('foreground-recovery-video-')?foregroundVideoReceipts:
      stage.startsWith('foreground-recovery-')?foregroundRecoveryReceipts:ordinary;
    const {limit}=lane;if(lane.count>=limit)return;const ordinal=++lane.count;
    // Reserve the final record for explicit truncation. Silence after the
    // bounded trace is not evidence that playback or background work stopped.
    const record=ordinal===limit?{stage:lane.end,ordinal,limit,suppressedStage:stage}:{stage,ordinal,...detail};
    try{host.console?.info?.('[YMCC:Wallpaper] '+JSON.stringify({...record,sinceInstallMs:Math.round(traceNow()-traceStarted)}));}catch{}
  };
  // Count attempts, not just completed callbacks: rapid switches and stalled
  // media cannot keep registering observers after this installation's limit.
  const compositionLimit=24;let compositionAttempts=0,compositionReceipts=0;
  const reserveComposition=()=>{if(compositionAttempts>=compositionLimit)return false;++compositionAttempts;return true;};
  const capable=typeof routerHook?.addPatch==='function'&&typeof routerHook?.removePatch==='function'&&typeof reactDom?.createPortal==='function';
  trace('install',{router:typeof routerHook?.addPatch==='function',portal:typeof reactDom?.createPortal==='function'});
  if(!capable)return ()=>{};
  let disposed=false,transportAvailable=true,enabled=false,nativeAdmission=false,playbackKnown=false,needReady=true,wallpaperDemand=false,sequence=0,current:WallpaperSelection|null=null,currentSeq=0,currentVisible=false,currentOwner:any=null,frame:any=null,contextPending=false,resumeGeneration=0,stateRevision=0,stateOwner:string|null=null;
  const retiredStateOwners=new Set<string>();
  const withdrawnReadyOwners=new Set<string>();
  let wakeReceipt:{owner:object;appId:string;started:number;revealedSeq?:number}|null=null;
  let foregroundRecovery:{started:number;hintRevision?:number;seq?:number;owner?:object;videoStage?:'accepted'|'revealed';preparing?:true}|null=null;
  const endForegroundRecovery=(reason:'route-inactive'|'selection-replaced')=>{
    const receipt=foregroundRecovery;foregroundRecovery=null;
    if(receipt?.seq!==undefined)trace('foreground-recovery-ended',{seq:receipt.seq,hintRevision:receipt.hintRevision,reason});
  };
  let fallbackReceipt:{seq:number;started:number;failedId:string;bindingRevision:number;originalId?:string}|null=null;
  const noteForegroundVideo=(stage:'accepted'|'revealed',seq:number,owner:object,reducedPlayback:boolean)=>{
    const receipt=foregroundRecovery;
    if(!receipt||receipt.seq!==seq||receipt.owner!==owner||seq!==currentSeq||owner!==currentOwner||!currentVisible)return;
    if(stage==='accepted'?receipt.videoStage!==undefined:receipt.videoStage!=='accepted')return;
    receipt.videoStage=stage;
    trace('foreground-recovery-video-'+stage,{seq,reducedPlayback,hintRevision:receipt.hintRevision,sinceHintMs:Math.round(traceNow()-receipt.started)});
  };
  const noteVideoReveal=(shown:WallpaperVideoFrame,owner:object,timing:Record<string,unknown>)=>{
    trace('video-ready',{appId:shown.appId,seq:shown.contextSeq,...timing,...mediaTraceIdentity(shown.entry)});
    if(!disposed&&enabled&&nativeAdmission&&foregroundRecovery)noteForegroundVideo('revealed',shown.contextSeq,owner,shown.entry.reducedPlayback===true);
    if(!wakeReceipt||wakeReceipt.revealedSeq!==undefined||disposed||!enabled||!nativeAdmission||!currentVisible||currentOwner!==owner||
       wakeReceipt.owner!==owner||wakeReceipt.appId!==shown.appId||shown.contextSeq!==currentSeq)return;
    wakeReceipt.revealedSeq=shown.contextSeq;
    trace('video-recovery-ready',{cause:'power-ready',seq:shown.contextSeq,revealAfterMs:Math.max(0,Math.round(traceNow()-wakeReceipt.started))});
  };
  const validEntry=(entry:any)=>entry&&typeof entry.assetId==='string'&&typeof entry.revision==='string'&&['video','image'].includes(entry.kind)&&typeof entry.url==='string'&&/^http:\/\/127\.0\.0\.1:\d+\/asset\/[a-z0-9-]+\.(mp4|webm|jpg|png|webp|bmp|ico)\?token=[a-f0-9]+$/.test(entry.url);
  const classes=wallpaperClasses(ui?.modules,typeof host?.__TABS_HOOK_INSTANCE?.qamState?.publicState==='function');const roots=new Set<any>();
  trace('classes',{home:!!classes.home,homeImages:!!classes.homeImages,detail:!!classes.detail,detailImages:!!classes.detailImages});
  const resets=new Set<()=>void>();const resetPlayers=()=>{for(const reset of resets)reset();};
  const listeners=new Set<()=>void>();const refresh=()=>{for(const listener of listeners)listener();};
  // Wallpaper frames update only their own surface. The Steam page rerenders
  // naturally from Steam props/state; this separate signal is teardown-only.
  const routeListeners=new Set<()=>void>();
  const fallbackForegroundHints=new Map<()=>void,()=>Document|undefined>();
  const owners=new Map<any,{node:HTMLElement;foreground:WallpaperForeground;visible:()=>boolean;clear:()=>void}>();
  const mountedIn=(doc:Document)=>{
    for(const {node} of owners.values())if(node.ownerDocument===doc&&node.isConnected)return true;
    return false;
  };
  const wallpaperDom=new WeakSet<Node>();
  const rememberWallpaperDom=(node:Node|null)=>{if(node)wallpaperDom.add(node);};
  const changedNativeSelection=(record:MutationRecord)=>{
    if(record.type!=='childList')return true;
    for(let i=0;i<record.addedNodes.length;i++)if(!wallpaperDom.has(record.addedNodes[i]))return true;
    for(let i=0;i<record.removedNodes.length;i++)if(!wallpaperDom.has(record.removedNodes[i]))return true;
    return false;
  };
  // Space identical, unacknowledged ready retries on existing events only.
  // First selection, changed intent, forced recovery and failed sends stay immediate.
  let readyContextSentAt:number|null=null;
  const bootstrapWaitOwner={};let stopBootstrapWait:(()=>void)|null=null;
  function syncBootstrapWait(){
    // Unknown local binding is not an OFF receipt. Only a visible, selected
    // route whose current context was not accepted may observe its arrival.
    const waiting=!disposed&&host.__YMCC_DECKY_MIRROR__==null&&contextPending&&currentVisible&&!!current&&roots.has(currentOwner);
    if(waiting){
      if(!stopBootstrapWait)stopBootstrapWait=client.waitForBootstrap(bootstrapWaitOwner,()=>{
        stopBootstrapWait=null;if(disposed)return;
        if(host.__YMCC_DECKY_MIRROR__!=null)client.bootstrapChanged();
        bootstrap();
      });
    }else{const stop=stopBootstrapWait;stopBootstrapWait=null;stop?.();}
  }
  const report=(selection:WallpaperSelection|null,owner:any,visible:boolean,force=false,hostReplaced=false)=>{
    if(disposed||!selection)return;
    // A forced transport/ready report may only revalidate its own visible route.
    // Unknown geometry is allowed; owners reject only a known hidden route.
    if(visible&&!owners.get(owner)?.visible()){if(currentOwner!==owner)return;visible=false;}
    // A cached background route cannot clear another route's live display.
    if(!visible&&currentOwner!==owner&&currentVisible&&owners.get(currentOwner)?.visible())return;
    const same=current?.appId===selection.appId&&currentOwner===owner&&currentVisible===visible;
    // After withdrawal the client cannot send ordinary hidden contexts.
    // Keep the initial withdrawal and the replacement host's ready handshake.
    const withdrawn=!visible&&!wallpaperDemand&&!hostReplaced;
    if(same&&withdrawn)return;
    if(!same)wakeReceipt=null;
    // A disconnected surface has nothing to redraw or send. Remember the
    // latest selection; the shared connection's open event reports it once.
    if(!transportAvailable){
      if(!same){current=selection;currentOwner=owner;currentVisible=visible;}
      contextPending=true;syncBootstrapWait();return;
    }
    if(same&&!force&&!contextPending&&!needReady)return;
    const now=needReady?traceNow():0;
    const sameReadyInFlight=needReady&&readyContextSentAt!==null&&now>=readyContextSentAt&&now-readyContextSentAt<1000;
    if(same&&!force&&!contextPending&&sameReadyInFlight)return;
    // Request sequencing fences incoming replies, not an already verified display.
    // Keep the same selected asset through a recheck, without inventing a new ack.
    const keep=same&&visible&&nativeAdmission&&enabled&&playbackKnown&&transportAvailable&&!!frame?.entry;
    if(!keep){frame=null;if(currentOwner)owners.get(currentOwner)?.clear();}
    fallbackReceipt=null;
    current=selection;currentVisible=visible;currentOwner=owner;currentSeq=++sequence;
    contextPending=withdrawn||!client.sendWallpaper('wallpaper.context',{contextSeq:currentSeq,appId:selection.appId,name:selection.name,visible,requestReady:needReady},hostReplaced);
    if(foregroundRecovery){
      if(!visible)endForegroundRecovery('route-inactive');
      else if(foregroundRecovery.owner&&foregroundRecovery.owner!==owner)endForegroundRecovery('selection-replaced');
      else if(foregroundRecovery.seq===undefined||same){
        if(!contextPending){foregroundRecovery.seq=currentSeq;foregroundRecovery.owner=owner;foregroundRecovery.videoStage=undefined;foregroundRecovery.preparing=undefined;}
        trace('foreground-recovery-context',{appId:selection.appId,seq:currentSeq,sent:!contextPending,hintRevision:foregroundRecovery.hintRevision});
      }else endForegroundRecovery('selection-replaced');
    }
    readyContextSentAt=needReady&&!contextPending?now:null;
    syncBootstrapWait();
    trace('context',{appId:selection.appId,seq:currentSeq,visible,sent:!contextPending,reason:withdrawn?'no-visible-demand':undefined});refresh();
  };
  // Late callbacks can only see the stopped gate for a retired document. The
  // active set keeps only live gates for message fan-out and plugin disposal.
  const foregrounds=new WeakMap<Document,WallpaperForeground>(),activeForegrounds=new Set<WallpaperForeground>();
  const normalHomeMounts=new Set<(doc:Document)=>void>();
  const foregroundFor=(doc:Document)=>{
    const current=foregrounds.get(doc);if(current)return current;
    const next=new WallpaperForeground(doc,()=>activeForegrounds.delete(next));
    foregrounds.set(doc,next);activeForegrounds.add(next);return next;
  };
  if(host.document?.defaultView)foregroundFor(host.document);
  // A foreground hint can outlive both React mounts. Confirm against the
  // real SP popup, never the unfocused SharedJSContext or an off-route page.
  let orphan:{root:Element;run:string;since:number;reported:boolean}|undefined;
  const liveHome=()=>{
    if(disposed||!transportAvailable||!classes.homeRoot||
       typeof routerHook?.addGlobalComponent!=='function'||typeof host.__TABS_HOOK_INSTANCE?.qamState?.publicState!=='function')return;
    const binding=host.__YMCC_DECKY_MIRROR__;
    if(!binding?.runId||binding.revoked===true||binding.wallpaperProtocol!==1)return;
    const main=ui?.Router?.WindowStore?.GamepadUIMainWindowInstance;
    if(main?.m_locationPathname!=='/library/home'||main.MenuStore?.GetOpenSideMenu?.()!==0)return;
    const doc=ui.findSP?.()?.document;
    if(!doc||mountedIn(doc))return;
    for(const currentDocument of fallbackForegroundHints.values())if(currentDocument()===doc)return;
    if(doc?.visibilityState!=='visible'||!doc.hasFocus()||doc.getElementById('ScreensaverPopup')||doc.getElementById('ScreensaverBrowser'))return;
    const homes=doc.getElementsByClassName(classes.homeRoot);
    if(homes.length!==1||!homes[0].isConnected||!homes[0].getClientRects().length)return;
    return {root:homes[0],run:binding.runId};
  };
  const missingHome=()=>{
    if(!orphan)return false;
    try{
      const home=liveHome();
      if(!home||home.root!==orphan.root||home.run!==orphan.run){orphan=undefined;return false;}
      return traceNow()-orphan.since>=1800;
    }catch{orphan=undefined;return false;}
  };
  // A native foreground hint reaches the shared context even when neither
  // route nor fallback ever mounted. This alone must never trigger recovery.
  let absent:{main:any;binding:any;run:string;first:number;last:number;revision:number;confirmed:boolean}|undefined;
  const noSurface=()=>{
    if(disposed||!transportAvailable||owners.size)return;
    const binding=host.__YMCC_DECKY_MIRROR__,main=ui?.Router?.WindowStore?.GamepadUIMainWindowInstance;
    if(binding?.wallpaperProtocol!==1||!binding.runId||binding.revoked===true||
       main?.m_locationPathname!=='/library/home'||main.IsOverlayWindow?.()!==false||main.IsAnyVRWindow?.()!==false)return;
    return {main,binding,run:binding.runId};
  };
  const unmounted=()=>{
    if(!absent)return false;
    const live=noSurface(),now=traceNow();
    if(!live||live.main!==absent.main||live.binding!==absent.binding||live.run!==absent.run||now<absent.last||now-absent.last>45000){
      absent=undefined;return false;
    }
    return absent.confirmed;
  };
  const observeMissing=(revision:number)=>{
    const live=noSurface(),now=traceNow();
    if(!live){absent=undefined;return;}
    if(!absent||live.main!==absent.main||live.binding!==absent.binding||live.run!==absent.run||now<absent.last||now-absent.last>45000){
      absent={...live,first:now,last:now,revision,confirmed:false};return;
    }
    if(revision<=absent.revision)return;
    absent.last=now;absent.revision=revision;
    if(!absent.confirmed&&now-absent.first>=1800){
      absent.confirmed=true;
      // A native foreground hint can outlive the initial router patch.
      // Once per confirmed absence, never start a second player or timer.
      mountHealth?.reconcileMain?.();
    }
  };
  if(mountHealth){mountHealth.missing=missingHome;mountHealth.unmounted=unmounted;}
  // A live SharedJSContext does not own the Home DOM. Revisit only a lost
  // mount on existing hints. Never grant focus or issue playback from here.
  const rediscoverHome=()=>{
    if(disposed||!transportAvailable||host.__YMCC_DECKY_MIRROR__?.revoked===true)return;
    if(owners.size)try{if(mountedIn(ui.findSP()?.document))return;}catch{return;}
    for(const check of fallbackForegroundHints.keys())try{check();}catch{/* A retired popup cannot restore Home. */}
    if(!mountHealth)return;
    try{
      const home=liveHome();
      if(!home){orphan=undefined;return;}
      if(orphan?.root!==home.root||orphan?.run!==home.run){
        orphan={...home,since:traceNow(),reported:false};
      }else if(orphan&&!orphan.reported&&missingHome()){
        orphan.reported=true;
        trace('foreground-recovery-home-unmounted',{page:'/library/home'});
        host.dispatchEvent(new host.Event('ymcc-decky-connection-result'));
      }
    }catch{orphan=undefined;}
  };
  const menuForegroundCheck=()=>{
    if(disposed||!transportAvailable||host.__YMCC_DECKY_MIRROR__?.revoked===true)return;
    rediscoverHome();
    (owners.get(currentOwner)?.foreground??foregrounds.get(host.document))?.recheckAfterMenuOpen();
  };
  function Surface(props:any){
    const players=React.useRef(null);const output=React.useRef(null);const root=React.useRef(null);const owner=React.useRef({}).current;const [,update]=React.useState(0);const [visible,setVisible]=React.useState(false);const admitted=React.useRef(false);const [surface,setSurface]=React.useState(null);const inView=React.useRef(false);const [viewport,setViewport]=React.useState(null);const imageNode=React.useRef(null);const [imageReady,setImageReady]=React.useState(null);
    const lastRepair=React.useRef(-Infinity);
    const suspendedOutput=React.useRef(null);
    const revisitSelection=React.useRef(null);
    React.useEffect(()=>{
      const node=root.current as HTMLElement|null;if(!node||disposed)return;const doc=node.ownerDocument,view=doc.defaultView;if(!view)return;
      const foreground=foregroundFor(doc);if(foreground.retired)return;
      const route:Element|null=props.routeRoot??node.closest('[data-ymcc-wallpaper-route]');
      foreground.bindNavigation(route);
      foreground.resumeOnMount();
      const belongs=(target:any)=>{const marked=target?.closest?.('[data-ymcc-wallpaper-route]');return !!route&&!!target&&route.contains(target)&&(!marked||marked===route);};
      const routeVisible=(target=route)=>{
        if(!target?.isConnected)return false;
        if(props.routeRoot&&target===route&&target.closest('[data-ymcc-wallpaper-route]'))return false;
        // Explicit CSS hiding is a veto, never require dimensions or focus on a
        // particular Steam element: late backgrounds/controller focus still work.
        try{const visibility=view.getComputedStyle(target).visibility;if(visibility==='hidden'||visibility==='collapse')return false;
          for(let element:Element|null=target;element;element=element.parentElement)if((element as HTMLElement).hidden||view.getComputedStyle(element).display==='none')return false;
        }catch{}return true;
      };
      const render=()=>update((n:number)=>n+1),reset=()=>players.current?.stop();listeners.add(render);resets.add(reset);
      orphan=absent=undefined;
      owners.set(owner,{node,foreground,visible:()=>foregroundFor(doc).localAllowed()&&routeVisible(),clear:()=>players.current?.clearCurrent()});
      let watchedCard:Element|null=null;
      const missingCardId=()=>!!watchedCard&&!/^(?!0+$)\d{1,20}$/.test(watchedCard.getAttribute('data-appid')??'');
      const selectedInVisibleRoute=(nativeHolder?:Element|null)=>{
        const focused=doc.activeElement,other=focused?.closest('[data-ymcc-wallpaper-route]');
        if(other&&other!==route&&routeVisible(other))return null;
        if(missingCardId())return null;
        const fromRoute=props.appId?{appId:String(props.appId),name:''}:null;
        return fromRoute||selectionFromElement(belongs(focused)?focused:null)||selectionFromElement(route?.querySelector('.gpfocus'))||
          // Steam's background holder exposes its current appid separately from
          // previousAppid/preloadAppid. Use that confirmed native selection when
          // either Home surface arrives before a card has keyboard focus.
          (props.page==='/library/home'&&classes.homeImages?selectionFromElement(nativeHolder===undefined?route?.querySelector('.'+classes.homeImages):nativeHolder):null);
      };
      let nativeSelectionDeferred=false,readNativeSelection:(()=>WallpaperSelection|null)|undefined,pauseNativeSelection:(()=>void)|undefined;
      let rebindFocusedCard:(()=>void)|undefined;
      const selectionSuspended=(veto:string|null)=>doc.visibilityState==='hidden'||veto==='document-suspended'||veto==='window-blurred'||veto==='screensaver';
      const normalHome=props.page==='/library/home'&&!props.routeRoot;
      let parkedRoute:MutationObserver|null=null;
      const watchParkedRoute=(parked:boolean)=>{
        if(!parked){parkedRoute?.disconnect();parkedRoute=null;return;}
        if(parkedRoute||!route?.isConnected||typeof view.MutationObserver!=='function')return;
        // A cold cached route has no background viewport observer yet.
        // Watch its own CSS chain only until it can request foreground proof.
        const watcher=new view.MutationObserver(()=>{
          if(parkedRoute===watcher&&foreground.localAllowed()&&routeVisible())updateVisibility();
        });
        parkedRoute=watcher;
        for(let element:Element|null=route;element;element=element.parentElement)
          watcher.observe(element,{attributes:true,attributeFilter:['class','style','hidden']});
      };
      const updateVisibility=(force=false)=>{
        const veto=foreground.localVeto()??(routeVisible()?null:'route-hidden');
        if(selectionSuspended(veto))pauseNativeSelection?.();
        if(normalHome){
          const parked=veto==='route-hidden';
          if(parked)nativeSelectionDeferred=true;
          watchParkedRoute(parked);
        }
        const local=veto===null,native=foreground.nativeAdmitted,show=local&&native,changed=admitted.current!==show;
        admitted.current=show;if(!show)players.current?.stop();setVisible(show);
        if(changed)trace(show?'foreground':'background',show?{page:props.page}:{page:props.page,veto:veto??'native-foreground-not-confirmed'});
        if(!local&&currentOwner===owner&&current)report(current,owner,false,force);
        if(local)roots.add(owner);else roots.delete(owner);bootstrap();
        if(!local)return;
        if(nativeSelectionDeferred||force&&(!currentOwner||currentOwner===owner)){
          nativeSelectionDeferred=false;
          const selection=readNativeSelection?readNativeSelection():selectedInVisibleRoute();
          if(selection){report(selection,owner,true,force);return;}
          if(normalHome&&!currentOwner)nativeSelectionDeferred=true;
        }
        if(currentOwner===owner&&current)report(current,owner,!missingCardId(),force);
      };
      const offVisibility=foreground.subscribe(updateVisibility);
      // A CSS-only return need not emit focus or remount a wallpaper portal.
      revisitSelection.current=()=>{if(nativeSelectionDeferred)updateVisibility();};
      const focus=(event:any)=>{
        if(!belongs(event.target)||!routeVisible())return;
        foreground.revalidateFocus(event);updateVisibility();
        if(!selectionSuspended(foreground.localVeto()))rebindFocusedCard?.();
        if(missingCardId()){
          if(currentOwner===owner&&currentVisible)report(current,owner,false);
          return;
        }
        const selection=props.appId?{appId:String(props.appId),name:''}:selectionFromElement(event.target);
        if(selection)report(selection,owner,foreground.localAllowed()&&routeVisible());
      };
      doc.addEventListener('focusin',focus,true);
      // HUD/QAM may already own the socket. Acquire wallpaper demand first;
      // no new connection event will replay an initial request on that socket.
      updateVisibility();const initiallyShown=routeVisible(),initial=initiallyShown?selectedInVisibleRoute():null;
      // Steam can publish the first appid to an existing holder after mount
      // without moving focus. Re-read on the next existing visibility edge.
      if(normalHome&&!initial)nativeSelectionDeferred=true;
      // A mounted Steam route may still have no foreground admission or card.
      // Record the actual one-time gate values; do not poll or relax playback.
      trace('route-mounted',{page:props.page,documentVisibility:doc.visibilityState,documentFocused:doc.hasFocus(),foregroundAllowed:foreground.allowed(),routeVisible:routeVisible(),selectionFound:!!initial,connected:transportAvailable,playbackKnown,enabled});
      if(initial)report(initial,owner,foreground.localAllowed()&&routeVisible(),true);
      let nativeObserver:MutationObserver|null=null;
      if(props.page==='/library/home'&&classes.homeImages){
        let watched:Element|null=null,watchedBackground:Element|null=null,nativeBound=false;
        // A virtualized Steam card can change AppID without another focusin.
        // Observe its own ID only, never the cards Steam is preloading.
        const focusedCard=()=>{
          const focused=doc.activeElement;
          const source=belongs(focused)?focused:route?.querySelector('.gpfocus');
          const card=source?.closest('[data-appid]');
          // The same focused node can lose its ID for a render before receiving
          // the next one. Do not fall back to the previous background meanwhile.
          if(source&&watchedCard?.contains(source)&&belongs(watchedCard)&&
             (!card||card.contains(watchedCard)))return watchedCard;
          return card&&belongs(card)?card:null;
        };
        const watchNativeSelection=()=>{
          const holder=route?.querySelector('.'+classes.homeImages)??null;
          const background=route?.querySelector('.'+classes.home!)??null;
          const card=focusedCard();
          if(!nativeBound||holder!==watched||background!==watchedBackground||card!==watchedCard){
            nativeBound=true;nativeObserver?.disconnect();watched=holder;watchedBackground=background;watchedCard=card;
            if(holder)nativeObserver?.observe(holder,{childList:true,subtree:true,attributes:true,attributeFilter:['src','class','data-appid']});
            if(background&&background!==holder)nativeObserver?.observe(background,{childList:true,subtree:!holder});
            if(route&&route!==holder&&route!==background)nativeObserver?.observe(route,{childList:true,subtree:!holder&&!background});
            if(card&&card!==holder&&card!==background&&card!==route)
              nativeObserver?.observe(card,{attributes:true,attributeFilter:['data-appid']});
          }
          return holder;
        };
        // These foreground vetoes have their own return events. Rebind and
        // read the current holder once on return, including any replacement.
        pauseNativeSelection=()=>{
          if(nativeBound){nativeObserver?.disconnect();nativeBound=false;watched=watchedBackground=null;}
          nativeSelectionDeferred=true;
        };
        readNativeSelection=()=>selectedInVisibleRoute(watchNativeSelection());
        rebindFocusedCard=()=>{if(watchedCard!==focusedCard())watchNativeSelection();};
        nativeObserver=new view.MutationObserver(records=>{
          // Unmounting our Home portal must not reclaim selection from Detail.
          if(disposed||!records.some(record=>record.attributeName==='data-appid'?
            record.target===watched||record.target===watchedCard&&watchedCard===focusedCard():changedNativeSelection(record)))return;
          const veto=foreground.localVeto();
          if(selectionSuspended(veto)){pauseNativeSelection?.();return;}
          if(veto!==null||!routeVisible()){nativeSelectionDeferred=true;return;}
          nativeSelectionDeferred=false;
          const selection=readNativeSelection?.();
          // report() still checks ownership and visibility at the send boundary.
          if(selection)report(selection,owner,true);
          else if(missingCardId()&&currentOwner===owner&&currentVisible)report(current,owner,false);
        });
        if(selectionSuspended(foreground.localVeto()))pauseNativeSelection();else watchNativeSelection();
      }
      // The first card can get React props without another DOM mutation.
      // One settlement per cold mount, no timer for a known card or hidden Home.
      let firstCard:number|undefined;
      if(normalHome&&!initial&&initiallyShown&&foreground.localAllowed()&&view.setTimeout){
        firstCard=view.setTimeout(()=>{
          firstCard=undefined;
          if(disposed||!owners.has(owner)||!node.isConnected||currentOwner||!foreground.localAllowed()||!routeVisible())return;
          const selected=readNativeSelection?readNativeSelection():selectedInVisibleRoute();
          if(selected){nativeSelectionDeferred=false;report(selected,owner,true);}
        },1000);
      }
      if(normalHome)for(const notify of normalHomeMounts){try{notify(doc);}catch{}}
      return foreground.own(retiring=>{
        if(firstCard!==undefined)view.clearTimeout(firstCard);
        revisitSelection.current=null;
        watchParkedRoute(false);
        nativeObserver?.disconnect();offVisibility();doc.removeEventListener('focusin',focus,true);
        admitted.current=false;players.current?.stop();
        const wasCurrent=currentOwner===owner;
        // The terminal pagehide has already suspended and reported the route.
        if(wasCurrent&&!disposed&&transportAvailable&&current&&(!retiring||currentVisible))client.sendWallpaper('wallpaper.context',{contextSeq:++sequence,appId:current.appId,name:current.name,visible:false});
        roots.delete(owner);listeners.delete(render);resets.delete(reset);owners.delete(owner);
        if(wasCurrent){currentOwner=null;current=null;currentVisible=false;contextPending=false;frame=null;wakeReceipt=null;}
        bootstrap();if(wasCurrent)refresh();
      });
    },[props.appId,props.routeRoot]);
    React.useEffect(()=>{
      const marker=root.current as HTMLElement|null,route:Element|null=props.routeRoot??marker?.closest('[data-ymcc-wallpaper-route]')??null;
      const View=marker?.ownerDocument.defaultView;
      if(!marker||!route||!View||!visible||!enabled){setSurface(null);return;}
      const foreground=foregroundFor(marker.ownerDocument);if(foreground.retired)return;
      const name=props.page==='/library/home'?classes.home:classes.detail;if(!name){trace('background-class-missing',{page:props.page});return;}
      const selector='.'+name;
      let target:Element|null=null;
      // Undefined before the first read, null while watching the missing target.
      let parents:Element[]|null|undefined;
       const couldRevealBackground=(records:MutationRecord[])=>{
         for(const record of records){
           if(record.type==='attributes'){
             const node=record.target as Element;
             if(node!==route&&route.contains(node)&&node.classList.contains(name))return true;
             continue;
           }
           for(let i=0;i<record.addedNodes.length;++i){
             const node=record.addedNodes[i];
             if(node.nodeType!==1||!route.contains(node))continue;
             const element=node as Element;
             if(element.classList.contains(name)||element.querySelector(selector))return true;
           }
         }
         return false;
       };
       const observer=new View.MutationObserver(records=>{
        const layer=output.current as HTMLDivElement|null;
        let lostLayer=false,checkBackground=false;
        let video:HTMLVideoElement|null=null;
        for(const record of records){
          if(record.type!=='childList'){checkBackground=true;continue;}
          if(record.target===target){
            if(!layer)continue;
            if(layer.parentNode===target){
              if(record.addedNodes.length&&Array.prototype.includes.call(record.addedNodes,layer))
                observer.observe(layer,{childList:true});
            }else if(Array.prototype.includes.call(record.removedNodes,layer))lostLayer=true;
          }else if(record.target===layer){
            // React releases and source switches also produce removals.
            // Only the current decoder can reclaim its own missing video.
            if(!record.removedNodes.length||video)continue;
            const currentVideo=players.current?.detachedVideo(layer);
            if(currentVideo&&Array.prototype.includes.call(record.removedNodes,currentVideo))video=currentVideo;
          }else checkBackground=true;
        }
        if(target&&layer&&(lostLayer||video)){
          const now=traceNow();
          if(!disposed&&enabled&&frame?.entry&&currentOwner===owner&&currentVisible&&admitted.current&&inView.current&&
             target.isConnected&&route.contains(target)&&target.classList.contains(name)&&foreground.allowed()&&
             now-lastRepair.current>=1000){
            lastRepair.current=now;
            if(lostLayer)target.appendChild(layer);
            if(video)layer.appendChild(video);
          }else{
            if(currentOwner===owner&&frame?.entry){
              const {assetId,revision,bindingRevision}=frame.entry;
              suspendedOutput.current={target,contextSeq:frame.contextSeq,assetId,revision,bindingRevision};
            }
            players.current?.stop();
            layer.remove();
            target.removeAttribute('data-ymcc-wallpaper-ready');
          }
        }
        // Changes below the known background cannot change its ancestor chain.
        if(checkBackground&&(parents!==null||couldRevealBackground(records)))find();
       });
      const find=()=>{
         const stillBackground=target?.classList.contains(name)===true;
         if(target&&parents&&stillBackground){
          let parent=target.parentElement,index=0;
          while(parent&&index<parents.length&&parent===parents[index]){parent=parent.parentElement;++index;}
          if(index===parents.length)return true;
        }
        // The same background can move within the route. Keep its portal,
        // but follow the new ancestors so the next replacement is observed.
         const next=target&&stillBackground&&route.contains(target)?target:route.querySelector(selector);
        if(!next&&parents===null)return false;
        if(next!==target||parents===undefined){target=next;setSurface(next);trace(next?'background-found':'background-waiting',{page:props.page});}
        observer.disconnect();
        if(next){
          // Only direct children along the current background's ancestor chain.
          // Game-card text/animation changes inside other branches are ignored.
           observer.observe(next,{childList:true,attributes:true,attributeFilter:['class']});
           if(output.current?.parentNode===next)observer.observe(output.current,{childList:true});
          parents=[];
          for(let parent=next.parentElement;parent;parent=parent.parentElement){
            parents.push(parent);
            observer.observe(parent,{childList:true});if(parent===route)break;
          }
        }else{
           // Steam may insert a background or give an existing node the class.
           // Filter these records before looking up the whole route again.
          parents=null;
           observer.observe(route,{childList:true,subtree:true,attributes:true,attributeFilter:['class']});
        }
        return !!next;
      };
      find();route.addEventListener('focusin',find,true);
      return foreground.own(()=>{observer.disconnect();route.removeEventListener('focusin',find,true);});
    },[props.page,props.appId,props.routeRoot,visible,enabled]);
    // Cached Steam routes and scrolled detail headers can stay mounted and
    // focused while their background is outside the viewport. Document focus
    // alone cannot authorize a decoder. Observe only this owned background;
    // no scroll listener, per-frame work or polling is needed.
    React.useEffect(()=>{
      const target=surface as Element|null,view=target?.ownerDocument.defaultView;
      if(!target||!view||!enabled||!visible){inView.current=false;setViewport(null);return;}
      const foreground=foregroundFor(target.ownerDocument);if(foreground.retired)return;
      let ended=false;
      const updateVisibility=(show:boolean)=>{
        if(ended)return;
        // Refresh a deferred card before the old display can become visible.
        if(show&&!inView.current)revisitSelection.current?.();
        inView.current=show;
        setViewport((previous:any)=>previous?.target===target&&previous.visible===show?previous:{target,visible:show});
        if(!show){suspendedOutput.current=null;players.current?.stop();}
      };
      if(typeof view.IntersectionObserver!=='function'){
        updateVisibility(target.isConnected);
        return foreground.own(()=>{ended=true;inView.current=false;});
      }
      const observer=new view.IntersectionObserver(entries=>{
        // A single delivery can contain both exit and re-entry. Only the
        // last observation of this surface should start or stop its decoder.
        for(let i=entries.length-1;i>=0;--i){
          const entry=entries[i];
          if(entry.target!==target)continue;
          updateVisibility(target.isConnected&&entry.isIntersecting&&entry.intersectionRect.width>0&&entry.intersectionRect.height>0);
          break;
        }
      });
      observer.observe(target);
      return foreground.own(()=>{ended=true;inView.current=false;observer.disconnect();});
    },[surface,enabled,visible]);
    const onScreen=!!surface?.isConnected&&viewport?.target===surface&&viewport.visible;
    // frame may belong to the preceding request for this exact owner/selection;
    // report revokes it synchronously whenever that display authority changes.
    // A duplicate Ready refresh is not a new selection. Keep native art after
    // a removal burst until the next viewport entry or a fresh offer.
    const suspended=suspendedOutput.current;
    const sameSuspended=suspended&&suspended.target===surface&&frame?.entry&&suspended.contextSeq===frame.contextSeq&&
      suspended.assetId===frame.entry.assetId&&suspended.revision===frame.entry.revision&&
      suspended.bindingRevision===frame.entry.bindingRevision;
    const active=!disposed&&enabled&&admitted.current&&currentOwner===owner&&frame?.entry&&visible&&onScreen&&!sameSuspended;
    const displayed=frame,imageKey=imageIdentity(active?displayed?.entry:null);
    // React owns only the contents of this mount. If Steam removes the mount
    // itself, React can still clean up or reuse the exact same media nodes.
    const layer=React.useMemo(()=>{
      if(!active||!surface)return null;
      const node=(surface as Element).ownerDocument.createElement('div');
      node.setAttribute('data-ymcc-wallpaper-surface',props.page);
      Object.assign(node.style,{position:'absolute',inset:'0',pointerEvents:'none',zIndex:'0',overflow:'hidden'});
      rememberWallpaperDom(node);
      return node;
    },[surface,active,props.page]);
    React.useLayoutEffect(()=>()=>{output.current?.remove();output.current=null;},[]);
    React.useLayoutEffect(()=>{
      // A selection can change again during render. Reconcile the actual
      // mounted node and its owner in the same commit, including removal.
      if(output.current!==layer){
        output.current?.remove();output.current=layer;lastRepair.current=-Infinity;
      }
      if(!sameSuspended)suspendedOutput.current=null;
      if(!layer||layer.parentNode||!surface?.isConnected||!admitted.current||!inView.current)return;
      surface.appendChild(layer);
      if(imageKey&&imageReady===imageNode.current&&imageReady?.complete&&imageReady.naturalWidth>0)
        surface.setAttribute('data-ymcc-wallpaper-ready','true');
    });
    const ownsImage=(node:HTMLImageElement)=>!disposed&&enabled&&admitted.current&&inView.current&&currentOwner===owner&&currentVisible&&imageNode.current===node&&node.isConnected&&imageKey!==null&&imageIdentity(frame?.entry)===imageKey&&foregroundFor(node.ownerDocument).allowed();
    const imageLoaded=(event:any)=>{
      const node=event.currentTarget as HTMLImageElement,shown=frame;
      if(!shown?.entry||!ownsImage(node)||!node.complete||node.naturalWidth<=0)return;
      const identity=mediaTraceIdentity(shown.entry);
      if(identity.mediaId)trace('image-decoded',{appId:shown.appId,seq:shown.contextSeq,kind:'image',...identity});
      setImageReady(node);
    };
    const imageFailed=(event:any)=>{
      if(!ownsImage(event.currentTarget))return;
      const failed=frame;setImageReady(null);(surface as HTMLElement|null)?.removeAttribute('data-ymcc-wallpaper-ready');frame=null;
      // Image error does not distinguish a failed request from bad bytes.
      trace('image-load-failed',{appId:failed.appId,seq:failed.contextSeq});refresh();
    };
    React.useEffect(()=>{
      const doc=root.current?.ownerDocument;if(!doc)return;
      if(!players.current)players.current=new WallpaperPlayers(doc,(failed,temporary)=>{
        if(disposed||!enabled||!admitted.current||currentOwner!==owner||!currentVisible||failed.contextSeq!==currentSeq||failed.appId!==current?.appId)return false;
        const status=temporary?'playback-interrupted':'playback-failed';
        const sent=client.sendWallpaper('wallpaper.status',{contextSeq:failed.contextSeq,appId:failed.appId,assetId:failed.entry.assetId,bindingRevision:failed.entry.bindingRevision,status});
        const sameFallback=temporary&&fallbackReceipt?.seq===failed.contextSeq&&
          fallbackReceipt.failedId===failed.entry.assetId&&fallbackReceipt.bindingRevision===failed.entry.bindingRevision;
        if(!sameFallback){
          fallbackReceipt=null;
          if(sent&&temporary){
            const started=traceNow();
            if(started-fallbackTraceWindow>=recoveryTraceWindowMs){fallbackTraceWindow=started;fallbackReceipts.count=0;}
            if(fallbackReceipts.count<fallbackReceipts.limit)fallbackReceipt={seq:failed.contextSeq,started,failedId:failed.entry.assetId,bindingRevision:failed.entry.bindingRevision};
          }
        }
        trace('playback-failed',{appId:failed.appId,seq:failed.contextSeq,sent,...(temporary?{temporary:true}:{})});return sent;
      },{
        entrance,allowed:()=>admitted.current,presented:(shown,timing)=>noteVideoReveal(shown,owner,timing),
        preparing:shown=>{
          if(disposed||!enabled||!admitted.current||!currentVisible||currentOwner!==owner||shown.contextSeq!==currentSeq||shown.appId!==current?.appId)return;
          const now=traceNow(),receipt=foregroundRecovery;
          if(now-preparationTraceWindow>=recoveryTraceWindowMs){preparationTraceWindow=now;preparationReceipts.count=0;}
          trace('video-preparing',{appId:shown.appId,seq:shown.contextSeq,reducedPlayback:shown.entry.reducedPlayback===true});
          if(receipt&&receipt.owner===owner&&receipt.seq===shown.contextSeq&&!receipt.preparing){
            receipt.preparing=true;
            trace('foreground-recovery-video-preparing',{seq:shown.contextSeq,reducedPlayback:shown.entry.reducedPlayback===true,hintRevision:receipt.hintRevision,sinceHintMs:Math.round(now-receipt.started)});
          }
        },
        retryStaleComposition:true,
        observeComposition:renewed=>!renewed&&reserveComposition()||
          wakeReceipt?.revealedSeq===currentSeq&&wakeReceipt?.owner===owner&&wakeFrameReceipts.count<wakeFrameReceipts.limit||
          !!foregroundRecovery&&foregroundRecovery.owner===owner&&foregroundRecovery.seq===currentSeq&&foregroundRecoveryReceipts.count<foregroundRecoveryReceipts.limit||
          !!fallbackReceipt?.originalId&&fallbackReceipt.seq===currentSeq&&frame?.entry?.assetId===fallbackReceipt.originalId&&fallbackReceipts.count<fallbackReceipts.limit||
          // An ordinary stale first frame may renew once, charged to the same install budget.
          renewed&&reserveComposition(),
        composited:(shown,{sinceRevealMs,presentedFrames})=>{
          if(disposed||!enabled||!admitted.current||currentOwner!==owner||!currentVisible||shown.contextSeq!==currentSeq||shown.appId!==current?.appId)return;
          if(compositionReceipts<compositionLimit)host.console?.info?.('[YMCC:Wallpaper] '+JSON.stringify({stage:'video-compositor-submit',ordinal:++compositionReceipts,appId:shown.appId,seq:shown.contextSeq,...mediaTraceIdentity(shown.entry),sinceRevealMs,presentedFrames,sinceInstallMs:Math.round(traceNow()-traceStarted)}));
          if(wakeReceipt?.revealedSeq===shown.contextSeq&&wakeReceipt.owner===owner&&wakeReceipt.appId===shown.appId){
            trace('video-recovery-first-frame',{cause:'power-ready',appId:shown.appId,seq:shown.contextSeq,
              submissionAfterMs:Math.max(0,Math.round(traceNow()-wakeReceipt.started)),presentedFrames});
            wakeReceipt=null;
          }
          if(foregroundRecovery?.seq===shown.contextSeq&&foregroundRecovery.owner===owner){
            trace('foreground-recovery-first-frame',{seq:shown.contextSeq,hintRevision:foregroundRecovery.hintRevision,sinceHintMs:Math.round(traceNow()-foregroundRecovery.started)});
            foregroundRecovery=null;
          }
          if(fallbackReceipt?.seq===shown.contextSeq&&fallbackReceipt.originalId===shown.entry.assetId&&fallbackReceipt.bindingRevision===shown.entry.bindingRevision){
            trace('video-fallback-first-frame',{appId:shown.appId,seq:shown.contextSeq,sinceRequestMs:Math.round(traceNow()-fallbackReceipt.started),presentedFrames});
            fallbackReceipt=null;
          }
        },
        recovering:(shown,detail)=>trace('video-recovery',{appId:shown.appId,seq:shown.contextSeq,...detail})
      });
      const player=players.current;
      if(!enabled||!visible||!onScreen||disposed){player.stop();return;}
      if(active&&displayed?.entry.kind==='video'&&output.current?.parentNode===surface){player.show(output.current,displayed);}else player.clearCurrent();
    });
    React.useEffect(()=>()=>{players.current?.stop();players.current=null;},[]);
    React.useLayoutEffect(()=>{
      if(imageReady&&(!active||imageReady!==imageNode.current))setImageReady(null);
      if(!surface||!active)return;
      const target=surface as HTMLElement;target.setAttribute('data-ymcc-wallpaper-target',props.page);
      // A static fallback can also fail or arrive late. Keep Steam's native
      // background until this exact image has decoded; old nodes own no output.
      if(imageKey&&imageReady===imageNode.current&&imageReady?.complete&&imageReady.naturalWidth>0)target.setAttribute('data-ymcc-wallpaper-ready','true');
      return()=>{target.removeAttribute('data-ymcc-wallpaper-target');target.removeAttribute('data-ymcc-wallpaper-ready');};
    },[surface,active,props.page,displayed?.entry?.kind,imageKey,imageReady]);
    const nativeImage=props.page==='/library/home'?classes.homeImages:classes.detailImages;
    const content=React.createElement(React.Fragment,null,active?React.createElement('style',{ref:rememberWallpaperDom},`[data-ymcc-wallpaper-target="${props.page}"]{opacity:1!important}[data-ymcc-wallpaper-target="${props.page}"] .${nativeImage}{transition:opacity ${displayed?.entry.kind==='video'?wallpaperEntranceMs(entrance):0}ms ease-out!important}[data-ymcc-wallpaper-target="${props.page}"][data-ymcc-wallpaper-ready="true"] .${nativeImage}{opacity:0!important}@media(prefers-reduced-motion:reduce){[data-ymcc-wallpaper-target="${props.page}"] .${nativeImage}{transition:none!important}}`):null,
      active&&frame.entry.kind==='image'?React.createElement('img',{key:imageKey,ref:imageNode,src:frame.entry.url,alt:'',onLoad:imageLoaded,onError:imageFailed,style:{width:'100%',height:'100%',objectFit:frame.entry.playback?.fit||'cover',opacity:frame.opacity??0.64,filter:(frame.blur??0)>0?`blur(${frame.blur}px)`:'none'}}):null);
    return React.createElement(React.Fragment,null,React.createElement('span',{ref:root,style:{display:'none'}}),layer?reactDom.createPortal(content,layer):null);
  }
  const patches:Array<{path:string;patch:any}>=[];
  let offExtra=()=>{},offConnection=()=>{},offRetry=()=>{},disposeFallback=()=>{},bootstrap=()=>{},bootstrapInstalled=false;
  function dispose(){
    if(disposed)return;disposed=true;
    orphan=undefined;
    if(mountHealth?.missing===missingHome)delete mountHealth.missing;
    if(mountHealth?.unmounted===unmounted)delete mountHealth.unmounted;
    absent=undefined;
    // A stale Steam route may reject its own removal. Still release every
    // local owner before returning that first error to the plugin cleanup log.
    let failed=false,firstError:unknown;
    const cleanup=(release:()=>void)=>{try{release();}catch(error){if(!failed){failed=true;firstError=error;}}};
    const stop=stopBootstrapWait;stopBootstrapWait=null;cleanup(()=>stop?.());
    cleanup(disposeFallback);
    fallbackForegroundHints.clear();
    // Notify live wrappers before stopping their document-owned effects.
    for(const listener of [...routeListeners])cleanup(listener);routeListeners.clear();
    for(const foreground of activeForegrounds)cleanup(()=>foreground.stop());activeForegrounds.clear();
    for(const reset of [...resets])cleanup(reset);resets.clear();
    frame=null;enabled=false;
    for(const listener of [...listeners])cleanup(listener);
    cleanup(offExtra);cleanup(offConnection);cleanup(offRetry);
    if(bootstrapInstalled)cleanup(()=>host.removeEventListener('ymcc-decky-bootstrap',bootstrap));
    if(bootstrapInstalled)cleanup(()=>host.removeEventListener('ymcc-decky-connection-check',menuForegroundCheck));
    for(const {path,patch} of patches)cleanup(()=>routerHook.removePatch(path,patch));patches.length=0;
    listeners.clear();owners.clear();roots.clear();
    cleanup(()=>client.setPassiveDemand('wallpaper',false));
    if(failed)throw firstError;
  }
  try{
  for(const path of ['/library/home','/library/app/:appid']){
    const patch=(route:any)=>{
      const original=route.children;const Original=original?.type;if(!Original)return route;
      const Wrapped=(props:any)=>{
        const wrapper=React.useRef(null);
        const [,updateRoute]=React.useState(0);
        React.useEffect(()=>{
          const node=wrapper.current as HTMLElement|null;if(disposed||!node)return;
          const foreground=foregroundFor(node.ownerDocument);if(foreground.retired)return;
          const listener=()=>updateRoute((n:number)=>n+1);routeListeners.add(listener);
          return foreground.own(()=>{routeListeners.delete(listener);});
        },[]);
        const renderer=props.renderFunc??original.props?.renderFunc;
        // Steam's detail route passes its confirmed overview to renderFunc, including shortcuts.
        const detailRenderer=React.useMemo(()=>typeof renderer==='function'?(overview:any,...args:any[])=>React.createElement(React.Fragment,null,
          React.createElement(Surface,{page:path,appId:overview?.appid}),renderer(overview,...args)):null,[renderer]);
        const detail=path==='/library/app/:appid'&&detailRenderer;
        if(disposed)return React.createElement(Original,{...original.props,...props});
        return React.createElement('div',{ref:wrapper,'data-ymcc-wallpaper-route':path,style:{position:'relative',width:'100%',height:'100%',isolation:'isolate'}},
          detail?null:React.createElement(Surface,{page:path,appId:props.match?.params?.appid??props.appid??original.props?.match?.params?.appid}),
          React.createElement('div',{style:{position:'relative',zIndex:1,width:'100%',height:'100%'}},React.createElement(Original,{...original.props,...props,...(detail?{renderFunc:detailRenderer}:{})})));
      };
      return {...route,children:React.createElement(Wrapped,original.props)};
    };
    // Track our callback before registration, including a commit-then-throw.
    // A successful API return replaces it with the actual registered handle.
    const owned={path,patch};patches.push(owned);owned.patch=routerHook.addPatch(path,patch);
  }
  offExtra=client.subscribeExtra((message:any)=>{
    if(!message||disposed||!transportAvailable)return;
    if(message.type==='wallpaper-foreground-hint'){
      const hintRevision=Number.isSafeInteger(message.hintRevision)&&message.hintRevision>=0?message.hintRevision:undefined;
      const started=traceNow();
      if(started-foregroundTraceWindow>=recoveryTraceWindowMs){
        foregroundTraceWindow=started;
        foregroundRecoveryProbes.count=foregroundRecoveryReceipts.count=foregroundVideoReceipts.count=0;
      }
      if(hintRevision!==undefined){
        rediscoverHome();
        if(mountHealth)try{observeMissing(hintRevision);}catch{absent=undefined;}
      }
      const currentSurface=owners.get(currentOwner);
      if((currentVisible&&nativeAdmission&&frame?.entry&&currentSurface?.visible())||!activeForegrounds.size){
        trace('foreground-recovery-skipped',{hintRevision,reason:activeForegrounds.size?'frame-current':'no-document'});return;
      }
      // Capture counts at hint ingress, without retaining the document set in delayed receipts.
      const hintDocuments=activeForegrounds.size;
      let hintMountedDocuments=owners.size?1:0;
      const receipt=(veto:string|null,settled:boolean)=>{
        // The first hint can precede Steam's route publication. Share its
        // finite settlement callbacks instead of adding a new polling loop.
        if(settled&&hintRevision!==undefined&&(!owners.size||orphan))rediscoverHome();
        if(!veto){
          // The last Ready could be the temporary sleep OFF. Only the host
          // can replace it; ask again as part of the visible context request.
          nativeAdmission=false;
          if(!enabled){needReady=true;readyContextSentAt=null;}
          if(foregroundRecoveryReceipts.count<foregroundRecoveryReceipts.limit)foregroundRecovery={started,hintRevision};
        }
        trace('foreground-recovery-recheck',{hintRevision,veto,settled,hintDocuments,hintMountedDocuments});
      };
      const recheck=(foreground:WallpaperForeground)=>foreground.recheckFromNativeHint(receipt,hintRevision);
      if(activeForegrounds.size===1){for(const foreground of activeForegrounds)recheck(foreground);return;}
      const mounted=new Set<WallpaperForeground>();
      for(const owner of owners.values())mounted.add(owner.foreground);
      hintMountedDocuments=mounted.size;
      const before=currentSeq;
      for(const foreground of mounted)recheck(foreground);
      // A mounted document that sent a visible request has handled this hint.
      // Documents between mounts can wait for a surface instead of running
      // a parallel settlement timer. Keep the cold no-surface fallback.
      const handled=currentSeq!==before&&currentVisible&&!contextPending;
      for(const foreground of activeForegrounds)if(!mounted.has(foreground)){
        if(handled)foreground.cancelForegroundRecheck();
        else if(mounted.size)foreground.parkUntilMount(receipt,hintRevision);
        else recheck(foreground);
      }
      return;
    }
    if(message.type!=='wallpaper-ready'&&message.type!=='wallpaper')return;
    // A scoped Ready can revoke playback just like a frame. Check the game
    // before either message can change the owner, revision or foreground.
    if((message.type==='wallpaper'||message.contextSeq!==undefined)&&message.contextSeq!==currentSeq)return;
    if(message.appId!==undefined&&message.appId!==current?.appId)return;
    const owner=typeof message.stateOwner==='string'&&message.stateOwner?message.stateOwner:null;
    if(!wallpaperDemand&&message.type==='wallpaper-ready'&&message.enabled===true){
      if(message.contextSeq===undefined&&message.foreground!==true&&owner&&owner.length<=128&&stateOwner&&owner!==stateOwner&&
         !retiredStateOwners.has(owner)&&!withdrawnReadyOwners.has(owner)&&withdrawnReadyOwners.size<8&&!currentVisible&&current&&currentOwner){
        // An unscoped hello only prompts a withdrawn request. It cannot grant playback or passive demand.
        withdrawnReadyOwners.add(owner);needReady=true;
        trace('ready-recheck',{reason:'host-changed'});report(current,currentOwner,false,true,true);
      }
      return;
    }
    const generation=Number(message.resumeGeneration);
    // Legacy wake ordering belongs to the renderer that published it. A new
    // owner's hint still needs the correlated Ready handshake below.
    if(message.type==='wallpaper-ready'&&message.resumeGeneration!==undefined&&
       (!Number.isSafeInteger(generation)||generation<=0||((!owner||owner===stateOwner)&&generation<=resumeGeneration)))return;
    if(owner&&owner!==stateOwner){
      if(retiredStateOwners.has(owner))return;
      if(stateOwner&&!(message.type==='wallpaper-ready'&&needReady&&message.contextSeq===currentSeq)){
        if(!needReady&&current&&currentOwner){needReady=true;trace('ready-recheck',{reason:'host-changed'});report(current,currentOwner,currentVisible,true);}return;
      }
      if(stateOwner){retiredStateOwners.add(stateOwner);if(retiredStateOwners.size>8)retiredStateOwners.delete(retiredStateOwners.values().next().value!);}
      stateOwner=owner;withdrawnReadyOwners.clear();stateRevision=0;resumeGeneration=0;wakeReceipt=null;fallbackReceipt=null;
    }
    if(message.stateRevision!==undefined){
      const revision=Number(message.stateRevision);if(!Number.isSafeInteger(revision)||revision<=0)return;
      if(revision<stateRevision){
        // A recreated YMCC renderer starts its local revision again. Confirm its
        // current intent with a fresh context, rather than waiting forever on
        // a revision belonging to the previous wallpaper host.
        if(message.type==='wallpaper-ready'&&needReady&&message.contextSeq===currentSeq){stateRevision=0;resumeGeneration=0;wakeReceipt=null;}
        else{if(!needReady&&current&&currentOwner){needReady=true;report(current,currentOwner,currentVisible,true);}return;}
      }
      stateRevision=revision;
    }
    // The host may send ready(OFF) and then a disabled empty frame. Keep
    // fencing and acknowledging both, but tear down the surface only once.
    const duplicateOff=playbackKnown&&!needReady&&!enabled&&frame===null&&!nativeAdmission&&message.foreground!==true&&message.enabled===false;
    if(message.enabled===false){wakeReceipt=null;foregroundRecovery=null;for(const foreground of activeForegrounds)foreground.cancelForegroundRecheck();}
    // A current host has already accepted this visible selection. Settle
    // its Ready request before foreground listeners can synchronously report it again.
    const acceptedSelection=message.type==='wallpaper-ready'&&message.enabled===true&&owner!==null&&
      Number.isSafeInteger(message.stateRevision)&&message.contextSeq===currentSeq&&currentVisible&&!contextPending;
    // Confirm each document below, but don't rerender an unchanged selection
    // for another acknowledgement of the frame already on screen.
    const stableOn=acceptedSelection&&playbackKnown&&!needReady&&enabled&&nativeAdmission&&message.foreground===true&&
      message.resumeGeneration===undefined&&message.requestContext!==true&&frame?.entry&&frame.contextSeq===currentSeq&&
      frame.stateOwner===owner&&frame.stateRevision===message.stateRevision;
    if(acceptedSelection){needReady=false;readyContextSentAt=null;}
    nativeAdmission=message.foreground===true;if(!nativeAdmission||message.enabled===false)fallbackReceipt=null;
    for(const foreground of activeForegrounds)foreground.confirmNative(nativeAdmission);
    if(message.type==='wallpaper-ready'){playbackKnown=true;needReady=false;readyContextSentAt=null;if(duplicateOff||stableOn)return;
      trace('ready',{enabled:message.enabled===true});const changed=enabled!==(message.enabled===true);enabled=message.enabled===true;
      const resumed=enabled&&Number.isSafeInteger(generation)&&generation>resumeGeneration;
      // Time the existing reveal and compositor callbacks from the admitted power message.
      if(enabled&&(resumed||message.requestContext===true)&&currentVisible&&current&&currentOwner){
        const started=traceNow();
        if(started-wakeTraceWindow>=recoveryTraceWindowMs){
          wakeTraceWindow=started;
          wakeReceipts.count=wakeFrameReceipts.count=0;
        }
        if(wakeReceipts.count<wakeReceipts.limit)wakeReceipt={owner:currentOwner,appId:current.appId,started};
      }
      if(resumed){resumeGeneration=generation;trace('native-resume',{generation});}if(!enabled||resumed){resetPlayers();frame=null;}
      if((changed&&!acceptedSelection||resumed||enabled&&message.requestContext===true)&&current&&currentOwner)report(current,currentOwner,currentVisible,true);refresh();return;}
    if(message.type!=='wallpaper'||message.contextSeq!==currentSeq||message.appId!==undefined&&message.appId!==current?.appId)return;
    // Older hosts can miss the initial ready push while passive demand is off.
    // A legacy frame correlated to the current request can bootstrap unknown intent;
    // once OFF is known, a cached frame cannot turn it back on.
    if(message.enabled===true&&!enabled&&(playbackKnown||message.stateRevision!==undefined))return;
    playbackKnown=true;needReady=false;readyContextSentAt=null;if(duplicateOff&&message.entry===null)return;
    enabled=message.enabled===true;if(!enabled)resetPlayers();
    if(!enabled||!nativeAdmission||!message.entry){
      const detail={appId:current?.appId,seq:currentSeq,enabled,status:typeof message.status==='string'?message.status.slice(0,64):undefined};
      trace('frame-empty',detail);if(foregroundRecovery?.seq===currentSeq)trace('foreground-recovery-frame-empty',{...detail,hintRevision:foregroundRecovery.hintRevision});
      frame=null;refresh();return;
    }
    const entry=message.entry;
    if(!validEntry(entry)){trace('frame-rejected',{appId:current?.appId,seq:currentSeq});return;}
    if(entry.kind==='video'&&foregroundRecovery)noteForegroundVideo('accepted',currentSeq,currentOwner,entry.reducedPlayback===true);
    // The host tags the original selected for this exact temporary failure.
    // This is diagnostic only; the existing frame and foreground checks own playback.
    if(fallbackReceipt?.originalId&&entry.assetId!==fallbackReceipt.originalId)fallbackReceipt=null;
    if(fallbackReceipt?.seq===currentSeq&&!fallbackReceipt.originalId&&message.fallbackFromAssetId===fallbackReceipt.failedId&&
       entry.kind==='video'&&entry.reducedPlayback!==true&&entry.assetId!==fallbackReceipt.failedId&&entry.bindingRevision===fallbackReceipt.bindingRevision){
      fallbackReceipt.originalId=entry.assetId;
      trace('video-fallback-original',{appId:current?.appId,seq:currentSeq,sinceRequestMs:Math.round(traceNow()-fallbackReceipt.started)});
    }
    const same=frame?.contextSeq===message.contextSeq&&frame?.entry?.url===entry.url&&frame?.entry?.assetId===entry.assetId&&frame?.entry?.revision===entry.revision&&frame?.entry?.bindingRevision===entry.bindingRevision&&frame?.entry?.recoverOriginal===entry.recoverOriginal&&frame?.opacity===message.opacity&&frame?.blur===message.blur&&JSON.stringify(frame?.entry?.playback)===JSON.stringify(entry.playback);
    frame=message;if(!same){trace('frame',{appId:current?.appId,seq:currentSeq,kind:entry.kind,...mediaTraceIdentity(entry)});refresh();}
  });
  offRetry=client.subscribeWallpaperRetry?.(seq=>{
    if(currentSeq===seq&&currentVisible&&current&&currentOwner&&owners.get(currentOwner)?.visible())report(current,currentOwner,true,true);
  })??offRetry;
  offConnection=client.subscribe(state=>{transportAvailable=state.connected;if(!state.connected){absent=undefined;wakeReceipt=null;foregroundRecovery=null;fallbackReceipt=null;nativeAdmission=false;for(const foreground of activeForegrounds){foreground.cancelForegroundRecheck();foreground.confirmNative(false);}playbackKnown=false;needReady=true;readyContextSentAt=null;resetPlayers();frame=null;enabled=false;resumeGeneration=0;stateRevision=0;stateOwner=null;retiredStateOwners.clear();withdrawnReadyOwners.clear();refresh();}else if(current&&currentOwner)report(current,currentOwner,currentVisible,true);},{connectionOnly:true});
  bootstrap=()=>{
    const wanted=!disposed&&roots.size>0&&host.__YMCC_DECKY_MIRROR__?.wallpaperProtocol===1&&host.__YMCC_DECKY_MIRROR__?.revoked!==true;
    if(wanted&&!wallpaperDemand){needReady=true;readyContextSentAt=null;}wallpaperDemand=wanted;
    client.setPassiveDemand('wallpaper',wanted);
    // A late bootstrap can grant demand without opening a new socket. Retry
    // only a context that was not accepted; ordinary focus/DOM updates stay idle.
    if(wanted&&transportAvailable&&contextPending&&currentVisible&&current&&currentOwner)report(current,currentOwner,true,true);
    syncBootstrapWait();
  };
  bootstrapInstalled=true;host.addEventListener('ymcc-decky-bootstrap',bootstrap);
  host.addEventListener('ymcc-decky-connection-check',menuForegroundCheck);bootstrap();
  const watchHomeMount=(notify:(doc:Document)=>void)=>{normalHomeMounts.add(notify);return()=>normalHomeMounts.delete(notify);};
  const watchForegroundHint=(check:()=>void,currentDocument:()=>Document|undefined)=>{
    absent=undefined;fallbackForegroundHints.set(check,currentDocument);return()=>fallbackForegroundHints.delete(check);
  };
  disposeFallback=installWallpaperRouteFallback({host,react:React,reactDom,ui,routerHook,homeRootClass:classes.homeRoot,Surface,isDisposed:()=>disposed,trace,watchHomeMount,watchForegroundHint});
    return dispose;
  }catch(error){try{dispose();}catch{}throw error;}
}
