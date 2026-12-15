// One foreground gate per Steam document, shared across route
// components. Route teardown must not forget a window blur or page freeze.
const focusSettlementDelays=[250,500,1250] as const;
export class WallpaperForeground {
  private focused:boolean;
  private frozen=false;
  private nativeCurrent=false;
  private screensaver=false;
  private navigationRoot:Element|null=null;
  private navigationObserver:MutationObserver|null=null;
  private recheckTimer:number|null=null;
  private recheck:{receipt:(veto:string|null,settled:boolean)=>void;attempt:number;revision?:number;saverReset?:true;awaitMount?:boolean}|null=null;
  private stopped=false;
  private detached=false;
  private listeners=new Set<(force:boolean)=>void>();
  private cleanups=new Set<()=>void>();
  private view:Window|null;
  constructor(private doc:Document,private readonly onRetired?:()=>void){
    this.view=doc.defaultView;
    this.focused=this.documentFocused();
    doc.addEventListener('visibilitychange',this.visibility);
    doc.addEventListener('freeze',this.suspend);
    doc.addEventListener('resume',this.resume);
    this.view?.addEventListener('blur',this.blur);
    this.view?.addEventListener('focus',this.focus);
    this.view?.addEventListener('pagehide',this.pagehide);
    this.view?.addEventListener('pageshow',this.resume);
  }
  private documentFocused(){try{return this.doc.hasFocus();}catch{return false;}}
  localVeto(){
    if(this.stopped)return 'retired';
    if(this.frozen)return 'document-suspended';
    if(this.screensaver)return 'screensaver';
    if(!this.view||this.view.closed)return 'window-unavailable';
    if(this.doc.visibilityState==='hidden')return 'document-hidden';
    if(!this.focused)return 'window-blurred';
    if(!this.documentFocused())return 'document-unfocused';
    return null;
  }
  localAllowed(){return this.localVeto()===null;}
  get nativeAdmitted(){return this.nativeCurrent;}
  allowed(){return this.nativeCurrent&&this.localAllowed();}
  bindNavigation(route:Element|null){
    const root=route?.closest('#MainNavMenu-Rest');
    if(this.stopped||!root||root.ownerDocument!==this.doc||root===this.navigationRoot)return;
    this.navigationObserver?.disconnect();this.navigationObserver=null;this.navigationRoot=root;
    // Steam mounts either native saver as a direct sibling of the gamepad UI.
    // CEF can retain document focus while that full-screen view covers the route.
    const sync=()=>{
      if(this.stopped||this.navigationRoot!==root)return;
      let covered=false;
      for(let child=root.firstElementChild;child;child=child.nextElementSibling){
        if((child.id==='ScreensaverPopup'||child.id==='ScreensaverBrowser')&&child.hasAttribute('data-react-nav-root')){covered=true;break;}
      }
      if(this.screensaver===covered)return;
      this.screensaver=covered;this.nativeCurrent=false;
      if(covered)this.pauseForegroundRecheck();
      else{
        // CEF may settle focus after uncovering, even if the original native
        // hint exhausted its checks before the saver took over.
        const work=this.recheck;
        if(work&&!work.saverReset&&work.attempt>focusSettlementDelays.length){work.saverReset=true;work.attempt=0;}
        if(this.advanceForegroundRecheck())return;
        // Saver teardown can restore document focus without a Window focus event.
        if(!work&&!this.focused&&!this.frozen&&this.doc.visibilityState==='visible'&&this.documentFocused())this.focused=true;
      }
      this.publish();
    };
    const Observer=(this.view as (Window&typeof globalThis)|null)?.MutationObserver;
    if(typeof Observer==='function'){
      this.navigationObserver=new Observer(sync);
      this.navigationObserver.observe(root,{childList:true});
    }
    sync();
  }
  // The authenticated host alone supplies current native Big Picture admission.
  // Local focus can request proof, but cannot grant playback by itself.
  confirmNative(current:boolean){
    // A reply can arrive while CEF is still settling a foreground hint.
    // Keep waiting for local focus, then ask for fresh host proof.
    const admitted=current&&!this.screensaver&&!this.recheck;
    if(admitted)this.cancelForegroundRecheck();
    if(this.stopped||this.nativeCurrent===admitted)return;
    this.nativeCurrent=admitted;this.publish();
  }
  // CEF may restore the document without another Window focus edge. A real
  // DOM focus event can confirm recovery; synthetic/background navigation cannot.
  revalidateFocus(event:Event){
    if(!event.isTrusted||this.stopped||this.screensaver||this.frozen||this.doc.visibilityState==='hidden'||!this.documentFocused())return;
    // Consume the pending hint through the same fresh-proof path as Window focus.
    if(this.recheck){this.pauseForegroundRecheck();this.advanceForegroundRecheck();return;}
    if(!this.focused){this.focused=true;this.publish();}
  }
  private pauseForegroundRecheck(){
    if(this.recheckTimer===null)return;
    // A delay already scheduled against this hint consumes one slot even
    // when a freeze, visibility change or route teardown cancels it early.
    const timer=this.recheckTimer;
    this.recheckTimer=null;
    // Cancelling the last delay also skips its callback, which normally
    // marks the exhausted window. A later distinct hint can then take over.
    if(this.recheck&&++this.recheck.attempt===focusSettlementDelays.length)
      ++this.recheck.attempt;
    this.view?.clearTimeout(timer);
  }
  cancelForegroundRecheck(){this.recheck=null;this.pauseForegroundRecheck();}
  parkUntilMount(receipt:(veto:string|null,settled:boolean)=>void,revision?:number){
    if(this.stopped)return;
    const work=this.recheck;
    if(work&&work.attempt>focusSettlementDelays.length&&(revision===undefined||revision!==work.revision))
      this.cancelForegroundRecheck();
    this.pauseForMount(receipt,revision);
  }
  private pauseForMount(receipt:(veto:string|null,settled:boolean)=>void,revision?:number){
    this.pauseForegroundRecheck();
    this.nativeCurrent=false;
    // A synchronous unmount can happen inside publish() or receipt().
    // Retire that callback's work even if a new surface mounts immediately.
    this.recheck={attempt:0,...this.recheck,receipt,revision,awaitMount:true};
  }
  resumeOnMount(){
    this.detached=false;
    if(!this.recheck?.awaitMount)return;
    this.recheck.awaitMount=false;this.advanceForegroundRecheck();
  }
  recheckAfterMenuOpen(){
    // A menu opening can observe silent focus restoration for a parked hint.
    // Use the existing receipt and leave the settlement timer untouched.
    const work=this.recheck;
    if(!work||this.recheckTimer!==null)return;
    this.advanceForegroundRecheck(work.receipt);
  }
  recheckFromNativeHint(receipt:(veto:string|null,settled:boolean)=>void,revision?:number){
    if(this.stopped)return;
    if(this.detached||this.recheck?.awaitMount){
      this.parkUntilMount(receipt,revision);
      return;
    }
    // CEF can settle focus or visibility without dispatching a DOM edge.
    // A new native hint may finish the pending check, but not extend it.
    if(this.recheck){
      const exhausted=this.recheck.attempt>focusSettlementDelays.length;
      const duplicate=revision!==undefined&&revision===this.recheck.revision;
      if(this.advanceForegroundRecheck(receipt)||duplicate)return;
      if(!exhausted){
        // Keep the existing timer and attempt count, but attribute delayed
        // focus to the latest numbered hint rather than the first one.
        if(revision!==undefined){
          this.recheck.revision=revision;
          this.recheck.receipt=receipt;
        }
        return;
      }
    }
    this.recheck={receipt,attempt:0,revision};this.advanceForegroundRecheck();
  }
  private advanceForegroundRecheck(renewedReceipt?: (veto:string|null,settled:boolean)=>void){
    const work=this.recheck;if(!work||work.awaitMount||this.recheckTimer!==null&&!renewedReceipt)return false;
    const veto=this.localVeto(),settled=work.attempt>0;
    if(veto===null||veto==='window-blurred'&&this.documentFocused()){
      this.cancelForegroundRecheck();this.focused=true;this.nativeCurrent=false;
      (renewedReceipt??work.receipt)(null,settled);this.publish(true);return true;
    }
    if(renewedReceipt)return false;
    if(work.attempt>focusSettlementDelays.length)return false;
    if(this.nativeCurrent){
      this.nativeCurrent=false;this.publish();
      if(this.recheck!==work)return false;
    }
    if(veto==='document-hidden'||veto==='document-suspended'||veto==='screensaver'){
      // Park one hint without a timer until the covering state is removed.
      work.receipt(veto,settled);return false;
    }
    if(veto!=='window-blurred'&&veto!=='document-unfocused'){
      this.cancelForegroundRecheck();work.receipt(veto,settled);return false;
    }
    work.receipt('document-unfocused',settled);
    if(this.recheck!==work)return false;
    const delay=focusSettlementDelays[work.attempt];
    // CEF can still deliver trusted focus after the timer budget. Keep one
    // pending hint for that event, without a timer or stale native admission.
    if(delay===undefined){++work.attempt;this.nativeCurrent=false;return false;}
    if(!this.view){this.cancelForegroundRecheck();return false;}
    // No steady-state poll: only this visible hint gets a short settlement budget.
    const timer=this.view.setTimeout(()=>{
      if(this.recheck!==work||this.recheckTimer!==timer)return;
      this.recheckTimer=null;++work.attempt;this.advanceForegroundRecheck();
    },delay);
    this.recheckTimer=timer;return false;
  }
  private publish(force=false){if(!this.stopped)for(const listener of this.listeners)listener(force);}
  private advanceOnPageReturn(event:Event){
    // Visibility and thaw can both observe focus before the pending timer.
    const receipt=event.isTrusted&&this.recheckTimer!==null?this.recheck?.receipt:undefined;
    return this.advanceForegroundRecheck(receipt);
  }
  private visibility=(event:Event)=>{
    if(this.doc.visibilityState==='hidden'){this.pauseForegroundRecheck();this.nativeCurrent=false;}
    else if(this.advanceOnPageReturn(event))return;
    else if(event.isTrusted&&!this.focused&&this.documentFocused()){this.focused=true;this.publish(true);return;}
    this.publish();
  };
  private blur=()=>{
    // If the document already reported focus loss, a delayed blur confirms it;
    // it must not cancel the pending return hint based on the old Window flag.
    if(this.recheck&&!this.recheck.awaitMount&&!this.screensaver&&!this.frozen&&this.doc.visibilityState!=='hidden'&&
      this.documentFocused())this.cancelForegroundRecheck();
    if(!this.focused&&!this.nativeCurrent)return;
    this.focused=false;this.nativeCurrent=false;this.publish();
  };
  private focus=()=>{
    // Visibility, thaw and saver exit already resume the parked hint.
    if(this.frozen||this.doc.visibilityState==='hidden')return;
    if(this.screensaver){this.focused=true;return;}
    // Window focus can precede document focus. Keep the original deadline
    // until the document can actually consume the hint.
    if(this.recheck&&(this.recheckTimer!==null||this.recheck.attempt>focusSettlementDelays.length)){
      this.advanceForegroundRecheck(this.recheck.receipt);
      return;
    }
    if(this.advanceForegroundRecheck())return;
    this.focused=true;
    this.publish();
  };
  private suspend=()=>{
    if(this.frozen)return;
    // CEF can freeze after the native hint arrives. Park it, but revoke playback.
    this.pauseForegroundRecheck();this.frozen=true;this.nativeCurrent=false;this.publish();
  };
  private pagehide=(event:PageTransitionEvent)=>{
    // A persisted page can consume its pending hint on pageshow, just like resume after freeze.
    if(!event.persisted)this.cancelForegroundRecheck();
    try{this.suspend();}finally{
      if(event.isTrusted&&event.persisted===false){
        try{this.stop();}finally{this.onRetired?.();}
      }
    }
  };
  private resume=(event:Event)=>{
    const wasFrozen=this.frozen;
    if(event.type==='pageshow'&&!(event as PageTransitionEvent).persisted&&!wasFrozen)return;
    // Resume and persisted pageshow can describe the same thaw. Revoke and
    // force fresh proof once; the companion event can still observe late focus.
    this.frozen=false;if(wasFrozen)this.nativeCurrent=false;
    if(this.advanceOnPageReturn(event))return;
    // A trusted page return can restore document focus without a Window edge.
    const regainedFocus=!this.recheck&&event.isTrusted&&!this.focused&&this.doc.visibilityState!=='hidden'&&this.documentFocused();
    if(regainedFocus)this.focused=true;
    this.publish(wasFrozen||regainedFocus);
  };
  subscribe(listener:(force:boolean)=>void){
    if(this.stopped)return()=>{};
    this.listeners.add(listener);
    return()=>{
      if(!this.listeners.delete(listener)||this.listeners.size)return;
      this.detached=true;
      const work=this.recheck;
      if(work)this.pauseForMount(work.receipt,work.revision);
    };
  }
  get retired(){return this.stopped;}
  // A terminal document replacement may precede React unmount. Both routes
  // release the same effect exactly once; temporary suspension does neither.
  own(cleanup:(retiring:boolean)=>void){
    if(this.stopped){cleanup(true);return()=>{};}
    const retire=()=>{if(this.cleanups.delete(retire))cleanup(true);};
    this.cleanups.add(retire);
    return()=>{if(this.cleanups.delete(retire))cleanup(false);};
  }
  stop(){
    if(this.stopped)return;this.stopped=true;this.listeners.clear();
    this.cancelForegroundRecheck();
    this.navigationObserver?.disconnect();this.navigationObserver=null;this.navigationRoot=null;
    this.doc.removeEventListener('visibilitychange',this.visibility);
    this.doc.removeEventListener('freeze',this.suspend);
    this.doc.removeEventListener('resume',this.resume);
    this.view?.removeEventListener('blur',this.blur);
    this.view?.removeEventListener('focus',this.focus);
    this.view?.removeEventListener('pagehide',this.pagehide);
    this.view?.removeEventListener('pageshow',this.resume);
    let failed=false,firstError:unknown;
    for(const cleanup of this.cleanups){try{cleanup();}catch(error){if(!failed){failed=true;firstError=error;}}}
    if(failed)throw firstError;
  }
}
