import {effectiveGameMediaRange,DEFAULT_GAME_MEDIA_PLAYBACK,randomGameMediaRange} from '../../src/bridge/gameMediaPlayback';
import {enterWallpaper,type WallpaperEntrance} from './wallpaperEntrance';
export interface WallpaperVideoFrame {contextSeq:number;appId:string;opacity?:number;blur?:number;entry:{assetId:string;revision:string;bindingRevision:number;kind:string;url:string;reducedPlayback?:true;recoverOriginal?:true;playback?:typeof DEFAULT_GAME_MEDIA_PLAYBACK};}
type StartupTiming={reducedPlayback:boolean;prepareMs:number;metadataMs:number|null;seekedMs:number|null;seekTargetS:number|null;};
type StartupMediaState={seeking:boolean;networkState:number;seekableAtTarget:boolean|null;bufferedAtTarget:boolean|null;};
interface PlayerOptions {entrance?:WallpaperEntrance;allowed?:()=>boolean;preparing?:(frame:WallpaperVideoFrame)=>void;presented?:(frame:WallpaperVideoFrame,detail:StartupTiming)=>void;retryStaleComposition?:boolean;observeComposition?:(renewed:boolean)=>boolean;composited?:(frame:WallpaperVideoFrame,detail:{sinceRevealMs:number;presentedFrames:number})=>void;recovering?:(frame:WallpaperVideoFrame,detail:{reason:string;inactiveMs:number;retryDelayMs:number;readyState:number;errorCode?:number;position?:number;startupMediaState?:StartupMediaState;fallbackReportSent?:boolean}&Partial<StartupTiming>)=>void;now?:()=>number;schedule?:(run:()=>void,delay:number)=>ReturnType<typeof setTimeout>;cancel?:(timer:ReturnType<typeof setTimeout>)=>void;}
type VideoAppearance=Pick<CSSStyleDeclaration,'objectFit'|'opacity'|'filter'>;
type Slot={node:HTMLVideoElement;frame:WallpaperVideoFrame;key:string;ready:boolean;dead:boolean;presented:boolean;firstProgressDue?:number;deferredReveal?:boolean;compositionRequest:{id:number}|null;animation:Animation|null;playRequested:boolean;appearance:VideoAppearance|null;playback:{start:number;end:number;initialStart:number}|null;loopRange:{duration:number;start:number;end:number}|null;position:number;startedAt:number;metadataAt:number|null;seekedAt:number|null;progressAt:number;stableAt:number|null;interruption:{at:number;reason:string}|null;};
const identity=(frame:WallpaperVideoFrame)=>JSON.stringify([frame.appId,frame.entry.assetId,frame.entry.revision,frame.entry.bindingRevision,frame.entry.url,frame.entry.playback||DEFAULT_GAME_MEDIA_PLAYBACK]);
const progressDeadlineMs=15000,interruptionDeadlineMs=2500,stablePlaybackMs=30000,foregroundRetryMs=60000;
const derivativeStartupMs=900;
const quickRecoveryMs=[500,2000] as const;
const canRecoverOriginal=(frame:WallpaperVideoFrame)=>frame.entry.reducedPlayback===true&&frame.entry.recoverOriginal===true;
// Only the selected video owns a source. No neighbor reads or predicted decoder.
export class WallpaperPlayers {
  private current:Slot|null=null;private container:HTMLElement|null=null;
  private readyTarget:HTMLElement|null=null;
  private pending:{key:string;frame:WallpaperVideoFrame;container:HTMLElement}|null=null;
  private selectionTimer:ReturnType<typeof setTimeout>|null=null;private selectedAt:number|null=null;
  private recovery:{key:string;frame:WallpaperVideoFrame;container:HTMLElement;position?:number}|null=null;
  private mediaTimer:ReturnType<typeof setTimeout>|null=null;private mediaVersion=0;private mediaWatchDue=Infinity;
  private selectedKey:string|null=null;private failure:{key:string;seq:number;deferred:boolean;temporary:boolean}|null=null;private retries=0;private selectedPresented=false;
  constructor(private doc:Document,private failed:(frame:WallpaperVideoFrame,temporary?:boolean)=>boolean|void,private options:PlayerOptions={}){}
  private now(){return this.options.now?.()??this.doc.defaultView?.performance.now()??Date.now();}
  private schedule(run:()=>void,delay:number){return this.options.schedule?this.options.schedule(run,delay):globalThis.setTimeout(run,delay);}
  private cancel(timer:ReturnType<typeof setTimeout>|null){if(timer!==null){if(this.options.cancel)this.options.cancel(timer);else globalThis.clearTimeout(timer);}}
  // Recheck before every source/play/reveal boundary; a late media event or
  // promise cannot revive a background decoder while React is catching up.
  private admitted(){try{return this.doc.visibilityState!=='hidden'&&this.doc.hasFocus()&&(this.options.allowed?.()??false);}catch{return false;}}
  private active(slot:Slot){return !slot.dead&&this.current===slot;}
  detachedVideo(container:HTMLElement){
    const slot=this.current;
    return slot&&!slot.dead&&this.container===container&&slot.node.parentNode!==container?slot.node:null;
  }
  private release(slot:Slot|null){
    if(!slot||slot.dead)return;slot.dead=true;
    const compositionRequest=slot.compositionRequest;slot.compositionRequest=null;
    if(compositionRequest!==null){try{slot.node.cancelVideoFrameCallback(compositionRequest.id);}catch{}}
    slot.animation?.cancel();slot.node.pause();slot.node.removeAttribute('src');slot.node.load();slot.node.remove();
  }
  // One optional compositor submission receipt per decoder, not a display or
  // sustained-playback guarantee. Neither registration nor delivery owns recovery.
  private observeComposition(slot:Slot,revealedAt?:number){
    const node=slot.node,{appId,contextSeq}=slot.frame;
    try{
      if(!this.options.composited||typeof node.requestVideoFrameCallback!=='function'||typeof node.cancelVideoFrameCallback!=='function'||!this.options.observeComposition?.(revealedAt!==undefined))return;
      const started=this.now();
      const request={id:node.requestVideoFrameCallback((_now,metadata)=>{
        if(slot.compositionRequest!==request)return;slot.compositionRequest=null;
        if(!this.active(slot)||!node.isConnected||node.parentNode!==this.container||!this.admitted()||slot.frame.appId!==appId)return;
        if(slot.frame.contextSeq!==contextSeq){
          // A fresh offer can keep this decoder. Never attribute its old
          // callback to the new sequence; renew at most once, without a timer.
          if(revealedAt===undefined&&slot.frame.contextSeq>contextSeq)this.observeComposition(slot,started);
          return;
        }
        const presentationTime=metadata.presentationTime,presentedFrames=metadata.presentedFrames;
        // Chromium's two timestamps can round the same instant differently.
        if(!Number.isFinite(presentationTime)||!Number.isSafeInteger(presentedFrames)||presentedFrames<1)return;
        if(presentationTime-started<-.001){
          // The first callback may describe a frame queued before reveal.
          // Share the single renewal with context changes and recheck the recovery budget.
          if(revealedAt===undefined&&this.options.retryStaleComposition)this.observeComposition(slot,started);
          return;
        }
        const sinceRevealMs=presentationTime-(revealedAt??started);
        try{this.options.composited?.(slot.frame,{sinceRevealMs:Math.round(Math.max(0,sinceRevealMs)),presentedFrames});}catch{}
      })};
      slot.compositionRequest=request;
    }catch{}
  }
  private cancelSelection(){this.cancel(this.selectionTimer);this.selectionTimer=null;this.pending=null;}
  private cancelMedia(){++this.mediaVersion;this.cancel(this.mediaTimer);this.mediaTimer=null;this.recovery=null;}
  private clearReadyTarget(){
    // Steam can move or detach the output before the decoder is released.
    const target=this.readyTarget;this.readyTarget=null;
    target?.removeAttribute('data-ymcc-wallpaper-ready');
  }
  private releaseCurrent(){this.cancelMedia();this.clearReadyTarget();this.release(this.current);this.current=null;}
  clearCurrent(){this.cancelSelection();this.releaseCurrent();this.container=null;this.selectedKey=null;this.failure=null;this.retries=0;this.selectedPresented=false;}
  stop(){this.clearCurrent();this.selectedAt=null;}
  // One deadline belongs to the active decoder or its pending local reopen.
  // timeupdate only records progress; it never allocates a timer per frame.
  // Stall signals may shorten the current watch but never replace an earlier
  // check. The callback rechecks real progress before taking recovery action.
  private confirmationDue(slot:Slot){
    if(!slot.ready&&!this.selectedPresented&&canRecoverOriginal(slot.frame))return slot.startedAt+derivativeStartupMs;
    const interruptionDue=slot.interruption?slot.interruption.at+(slot.interruption.reason==='seek-timeout'?5000:interruptionDeadlineMs):Infinity;
    // A pre-play buffering deadline can also fall just after first reveal.
    return Math.max(slot.firstProgressDue??0,Math.min(slot.progressAt+progressDeadlineMs,interruptionDue));
  }
  private watch(slot:Slot,due=this.confirmationDue(slot)){
    if(!this.active(slot))return;
    if(this.mediaTimer!==null){
      if(this.mediaWatchDue<=due)return;
      this.cancelMedia();
    }
    const version=++this.mediaVersion;
    this.mediaWatchDue=due;
    this.mediaTimer=this.schedule(()=>{
      if(version!==this.mediaVersion||!this.active(slot))return;++this.mediaVersion;this.mediaTimer=null;
      if(!this.admitted()){this.stop();return;}
      this.progress(slot);
      const nextDue=this.confirmationDue(slot);
      if(nextDue>this.now()){this.watch(slot,nextDue);return;}
      if(!slot.ready){
        // Media can finish its initial seek before the queued ready event runs.
        this.updateReady(slot);
        if(!this.active(slot))return;
        if(slot.ready){this.watch(slot);return;}
        if(!this.selectedPresented&&canRecoverOriginal(slot.frame)){
          this.recover(slot,slot.node.error?'media-error':'derivative-startup-timeout');return;
        }
      }
      this.recover(slot,slot.interruption?.reason??'progress-timeout');
    },Math.max(0,due-this.now()));
  }
  private progress(slot:Slot,observedPosition?:number){
    if(!this.active(slot)||!slot.ready||slot.node.paused||slot.node.seeking)return;
    const position=observedPosition??slot.node.currentTime;
    if(!Number.isFinite(position)||Math.abs(position-slot.position)<.02)return;
    // A surface can return without another canplay or seeked. Progress may
    // finish an already confirmed play, but hidden media cannot renew its watch.
    if(!slot.presented){
      if(!slot.deferredReveal)return;
      this.confirmPlaying(slot);
      if(!this.active(slot)||!slot.presented)return;
    }
    slot.position=position;slot.progressAt=this.now();
    // Real progress after an interruption starts a new stability window.
    if(slot.interruption||slot.stableAt===null)slot.stableAt=slot.progressAt;
    slot.interruption=null;
    if(slot.progressAt-slot.stableAt>=stablePlaybackMs)this.retries=0;
  }
  private interrupted(slot:Slot,reason:string){
    if(reason==='pause')slot.deferredReveal=false;
    if(!this.active(slot)||!slot.ready||slot.node.seeking)return;
    if(!this.admitted()){this.stop();return;}
    this.progress(slot);if(slot.interruption)return;
    slot.interruption={at:this.now(),reason};
    this.watch(slot,this.confirmationDue(slot));
  }
  private seeking(slot:Slot){
    if(!this.active(slot)||!slot.presented||slot.frame.entry.recoverOriginal!==true||slot.interruption)return;
    if(!this.admitted()){this.stop();return;}
    slot.interruption={at:this.now(),reason:'seek-timeout'};
    this.watch(slot,this.confirmationDue(slot));
  }
  private recover(slot:Slot,reason='media-error'){
    if(!this.active(slot))return;
    if(!this.admitted()){this.stop();return;}
    // A playing event can confirm this node before an earlier play promise rejects.
    if(reason==='play-rejected'&&slot.presented&&!slot.node.paused&&!slot.node.ended&&!slot.node.error&&
       slot.node.readyState>=2&&slot.node.parentNode===this.container&&slot.node.isConnected!==false)return;
    // Read only the current node error before releasing its src/load state.
    // A timeout, abort, network failure or play() rejection does not prove bad bytes.
    const errorCode=slot.node.error?.code,readyState=slot.node.readyState,inactiveMs=Math.max(0,Math.round(this.now()-slot.progressAt));
    const frame=slot.frame,container=this.container,key=slot.key;
    // During a seek currentTime can already point at the failed destination.
    const resumeAt=slot.ready?(slot.node.seeking?slot.position:slot.node.currentTime):undefined;
    const position=Number.isFinite(resumeAt)?resumeAt:undefined;
    const coldStartupTimeout=reason==='derivative-startup-timeout';
    // Releasing the source resets its network and seek state. Snapshot only
    // the existing timeout receipt, never sample these ranges during playback.
    const startup=coldStartupTimeout&&this.options.recovering?{...this.startupTiming(slot),startupMediaState:this.startupMediaState(slot)}:undefined;
    this.releaseCurrent();
    if(!container||this.selectedKey!==key)return;
    // A failed read or rejected source before the first frame does not prove
    // the derivative is corrupt. Use the original for this selection now.
    const coldReadFailure=!this.selectedPresented&&reason==='media-error'&&(errorCode===2||errorCode===4);
    const warmRetryFailed=this.selectedPresented&&this.retries>=1&&errorCode!==3;
    const temporary=canRecoverOriginal(frame)&&(coldStartupTimeout||coldReadFailure||warmRetryFailed);
    const terminal=temporary||this.retries>=2&&(errorCode===3||errorCode===4&&frame.entry.reducedPlayback===true);
    // Exhausted transient failures retain one selected-foreground retry. Only
    // sustained playback progress restores the quick budget; rerenders do not.
    const delay=terminal?0:this.retries>=2?foregroundRetryMs:quickRecoveryMs[this.retries++];
    const coldFallback=coldStartupTimeout&&temporary;
    const version=this.mediaVersion;
    let fallbackReportSent:boolean|void=undefined;
    try{
      // Fold the local send result into the timeout receipt. The separate
      // failure trace has a shorter budget; neither trace is a host ACK.
      if(coldFallback)fallbackReportSent=this.reportFailure(key,frame,temporary);
    }finally{
      try{this.options.recovering?.(frame,{reason,inactiveMs,retryDelayMs:delay,readyState,errorCode,position,...startup,
        ...(typeof fallbackReportSent==='boolean'?{fallbackReportSent}:{})});}catch{}
    }
    // A recovery notification may synchronously retire or replace this selection.
    if(this.selectedKey!==key)return;
    if(!this.admitted()){this.stop();return;}
    if(version!==this.mediaVersion)return;
    if(terminal){if(!coldFallback)this.reportFailure(key,frame,temporary);return;}
    const recovery={key,frame,container,position};this.recovery=recovery;
    this.mediaTimer=this.schedule(()=>{
      if(this.recovery!==recovery)return;this.mediaTimer=null;this.recovery=null;
      if(!this.admitted()){this.stop();return;}
      if(this.selectedKey===key)this.display(recovery.container,recovery.frame,recovery.key,recovery.position);
    },delay);
  }
  private reportFailure(key:string,frame:WallpaperVideoFrame,temporary:boolean){
    // A held frame can fail while the host is confirming a newer context.
    // Record the attempted sequence even if the socket refused the send.
    this.cancelMedia();
    const failure={key,seq:frame.contextSeq,deferred:false,temporary};this.failure=failure;
    const sent=this.failed(frame,temporary);failure.deferred=sent===false;
    if(temporary&&this.failure===failure){
      // Socket acceptance is not a host receipt. The host deduplicates this
      // exact read-only handoff; never retry a permanent cache mutation here.
      const version=++this.mediaVersion;
      this.mediaTimer=this.schedule(()=>{
        if(version!==this.mediaVersion||this.failure!==failure)return;
        ++this.mediaVersion;this.mediaTimer=null;
        if(!this.admitted()){this.stop();return;}
        this.failed(frame,true);
      },quickRecoveryMs[sent===false?0:1]);
    }
    return sent;
  }
  private startupTiming(slot:Slot):StartupTiming {
    const elapsed=(at:number|null)=>at===null?null:Math.max(0,Math.round(at-slot.startedAt));
    const target=slot.playback?.initialStart;
    return {reducedPlayback:slot.frame.entry.reducedPlayback===true,prepareMs:elapsed(this.now())!,metadataMs:elapsed(slot.metadataAt),seekedMs:elapsed(slot.seekedAt),seekTargetS:target===undefined?null:Math.round(target*1000)/1000};
  }
  private startupMediaState({node,playback}:Slot):StartupMediaState {
    const target=playback?.initialStart;
    const covers=(read:()=>TimeRanges):boolean|null=>{
      if(target===undefined||!Number.isFinite(target))return null;
      try{
        const ranges=read(),count=ranges.length,limit=Math.min(count,8);
        for(let i=0;i<limit;++i)if(ranges.start(i)<=target&&target<ranges.end(i))return true;
        return count===limit?false:null;
      }catch{return null;}
    };
    return {seeking:node.seeking,networkState:node.networkState,seekableAtTarget:covers(()=>node.seekable),bufferedAtTarget:covers(()=>node.buffered)};
  }
  private updateReady(slot:Slot){
    if(!this.active(slot))return;if(!this.admitted()){this.stop();return;}
    const {node,playback:range}=slot;
    if(node.error||node.readyState<2||node.seeking||!range)return;
    if(!slot.ready){
      const landed=node.currentTime;
      if(!Number.isFinite(landed)||landed<range.initialStart-.08)return;
      // Seek rounding is not playback progress at the first watchdog check.
      slot.position=landed;
      slot.progressAt=this.now();slot.ready=true;node.dataset.ymccPrepared='true';
      // Retire the short cold watch; healthy derivatives use the normal watch.
      if(!this.selectedPresented&&canRecoverOriginal(slot.frame)){this.cancelMedia();this.watch(slot);}
    }
    this.play(slot);
  }
  private create(frame:WallpaperVideoFrame,key:string,position?:number):Slot {
    const startedAt=this.now();
    const node=this.doc.createElement('video');node.muted=true;node.loop=true;node.playsInline=true;node.preload='metadata';node.style.width='100%';node.style.height='100%';node.setAttribute('aria-hidden','true');
    const slot:Slot={node,frame,key,ready:false,dead:false,presented:false,compositionRequest:null,animation:null,playRequested:false,appearance:null,playback:null,loopRange:null,position:0,startedAt,metadataAt:null,seekedAt:null,progressAt:startedAt,stableAt:null,interruption:null};
    node.addEventListener('loadedmetadata',()=>{if(!this.active(slot))return;if(!this.admitted()){this.stop();return;}if(slot.playback)return;slot.metadataAt=this.now();slot.playback=randomGameMediaRange(node.duration,frame.entry.playback||DEFAULT_GAME_MEDIA_PLAYBACK);if(position!==undefined&&position>=slot.playback.start&&position<slot.playback.end-.08)slot.playback.initialStart=position;node.dataset.ymccPlaybackStart=String(slot.playback.initialStart);node.dataset.ymccPlaybackEnd=String(slot.playback.end);slot.position=slot.playback.initialStart;node.currentTime=slot.position;});
    for(const event of ['loadeddata','seeked','canplay'])node.addEventListener(event,()=>{
      if(event==='seeked'&&!slot.ready&&this.active(slot)&&slot.playback&&slot.seekedAt===null)slot.seekedAt=this.now();
      this.updateReady(slot);
    });
    node.addEventListener('timeupdate',()=>{
      if(!this.active(slot))return;if(!this.admitted()){this.stop();return;}
      // A queued update must not overwrite the selected seek or a pending loop seek.
      if(!slot.ready||node.seeking||!slot.playback)return;
      if(node.readyState<1){this.progress(slot);return;}
      const duration=node.duration;
      let range=slot.loopRange;
      if(!range||!Object.is(range.duration,duration))range=slot.loopRange={duration,...effectiveGameMediaRange(duration,slot.playback)};
      const position=node.currentTime;
      if(position<range.start||range.end>range.start&&position>=range.end){
        node.currentTime=range.start;this.progress(slot);return;
      }
      this.progress(slot,position);
    });
    node.addEventListener('error',()=>this.recover(slot));
    node.addEventListener('playing',()=>this.confirmPlaying(slot));
    node.addEventListener('seeking',()=>this.seeking(slot));
    for(const event of ['waiting','stalled','pause'])node.addEventListener(event,()=>this.interrupted(slot,event));
    node.src=frame.entry.url;
    return slot;
  }
  private play(slot:Slot){
    if(!this.active(slot))return;
    if(!this.admitted()){this.stop();return;}
    if(!slot.node.paused){
      if(slot.deferredReveal)this.confirmPlaying(slot);
      return;
    }
    slot.deferredReveal=false;
    // show() can revisit an already prepared video during a loop seek.
    // Let the existing seeked/canplay handlers resume the paused decoder.
    if(slot.playRequested||slot.node.seeking)return;
    slot.playRequested=true;
    // A rejection and a never-settling play use the same bounded recovery as a
    // failed load. Ready-event storms cannot form a microtask retry loop.
    try{
      void Promise.resolve(slot.node.play()).then(
        ()=>this.confirmPlaying(slot),
        ()=>this.recover(slot,'play-rejected')
      ).finally(()=>{slot.playRequested=false;});
    }catch{slot.playRequested=false;this.recover(slot,'play-threw');}
  }
  private confirmPlaying(slot:Slot){
    // Decode readiness and paused=false can both precede a pending play().
    // Keep Steam's image until the current source actually starts.
    if(!this.active(slot)||!slot.ready||slot.presented)return;
    if(!this.admitted()){this.stop();return;}
    const node=slot.node;
    if(node.paused||node.error){slot.deferredReveal=false;return;}
    // A seek or surface move can overlap both playing and play fulfillment.
    // Resume on the next ready event or show() without requesting play again.
    slot.deferredReveal=node.seeking||node.readyState<2||node.parentNode!==this.container||node.isConnected===false;
    if(slot.deferredReveal)return;
    this.reveal(slot);
  }
  private reveal(slot:Slot){
    if(!this.active(slot)||!this.container)return;
    if(!this.admitted()){this.stop();return;}
    const node=slot.node;if(node.style.visibility!=='visible')node.style.visibility='visible';
    if(!slot.presented){
      slot.presented=true;this.selectedPresented=true;
      // Late play confirmation needs time to advance, but isn't itself progress.
      slot.firstProgressDue=this.now()+interruptionDeadlineMs;
      try{slot.animation=enterWallpaper(node,this.options.entrance);}catch{/* An unavailable transition must not block the ready marker. */}
      node.dataset.ymccEntrance=this.options.entrance||'fade';
      try{this.options.presented?.(slot.frame,this.startupTiming(slot));}catch{/* Diagnostics cannot veto playback. */}
      if(!this.active(slot)||!this.container)return;
      this.observeComposition(slot);
    }
    const target=this.container.parentElement;
    if(target!==this.readyTarget){this.clearReadyTarget();this.readyTarget=target;}
    if(target&&target.getAttribute('data-ymcc-wallpaper-ready')!=='true')target.setAttribute('data-ymcc-wallpaper-ready','true');
  }
  show(container:HTMLElement,frame:WallpaperVideoFrame){
    if(!this.admitted()){this.stop();return;}
    // Pending selection and recovery are updated only by offers with this key.
    const key=identity(frame);
    if(this.pending?.key===key){this.pending.frame=frame;this.pending.container=container;return;}
    if(this.recovery?.key===key){this.recovery.frame=frame;this.recovery.container=container;return;}
    const failure=this.failure;
    if(failure?.key===key){
      // A local send is not a host ACK. A fresh offer of the same derivative
      // can replace a context-scoped fallback. Renew only that read-only handoff;
      // do not repeat a locally queued permanent failure.
      if(frame.contextSeq>failure.seq){
        if(failure.temporary?canRecoverOriginal(frame):failure.deferred)this.reportFailure(key,frame,failure.temporary);
        else if(failure.temporary)this.cancelMedia();
      }
      return;
    }
    if(this.selectedKey!==key){
      const now=this.now(),rapid=this.selectedAt!==null&&now-this.selectedAt<120;this.selectedAt=now;
      this.clearCurrent();this.selectedKey=key;
      if(rapid){
        // A quick pass over intermediate cards must not start a decoder or
        // fetch a full clip. One short latest-selection timer, never polling.
        const next={key,frame,container};this.pending=next;
        const start=()=>{if(this.pending!==next)return;this.selectionTimer=null;this.pending=null;if(this.admitted())this.display(next.container,next.frame,next.key);};
        this.selectionTimer=this.schedule(start,90);return;
      }
    }
    this.display(container,frame,key);
  }
  private display(container:HTMLElement,frame:WallpaperVideoFrame,key:string,position?:number){
    if(!this.admitted()){this.stop();return;}
    if(this.selectedKey!==key||this.failure?.key===key)return;
    if(this.current?.key!==key){
      this.releaseCurrent();
      const created=this.current=this.create(frame,key,position);
      this.container=container;
      try{this.options.preparing?.(frame);}catch{} // Diagnostics cannot veto startup.
      if(!this.active(created))return;
      if(!this.admitted()){this.stop();return;}
      this.watch(created);
      if(created.frame!==frame||this.container!==container)return;
    }
    const slot=this.current!;slot.frame=frame;this.container=container;
    const node=slot.node;
    const objectFit=frame.entry.playback?.fit||'cover',opacity=String(frame.opacity??.64),filter=(frame.blur??0)>0?`blur(${frame.blur}px)`:'none';
    const appearance=slot.appearance;
    if(!appearance||appearance.objectFit!==objectFit||appearance.opacity!==opacity||appearance.filter!==filter){
      slot.appearance={objectFit,opacity,filter};Object.assign(node.style,slot.appearance);
    }
    const visibility=slot.presented?'visible':'hidden';if(node.style.visibility!==visibility)node.style.visibility=visibility;
    if(node.parentNode!==container)container.appendChild(node);
    // Metadata and the selected random seek must be ready before play().
    if(slot.presented)this.reveal(slot);
    if(slot.ready)this.play(slot);
  }
}
