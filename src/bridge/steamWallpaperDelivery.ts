import type {MirrorPeer} from './deckyMirrorRelay';
type Channel='ready'|'frame'|'context-receipt';
type Message=Record<string,unknown>;
interface Slot {message:Message;signature:string;version:number;acknowledged:number;transport?:AbortController;retryAt:number|null;attempt:number;current?:()=>boolean;retired?:true;}
interface Ports {send:(peer:MirrorPeer,message:Message,signal:AbortSignal)=>Promise<boolean>;schedule:typeof setTimeout;cancel:typeof clearTimeout;now:()=>number;}
interface RetryTimer {at:number;handle:ReturnType<typeof setTimeout>;}
const retryDelays=[250,1000,3000,10000,20000];
function clearRetry(slot:Slot){slot.retryAt=null;slot.attempt=0;}
function retireAdmission(slot:Slot){slot.acknowledged=slot.version;slot.retired=true;clearRetry(slot);}
// Only replacement media for the same live selection inherits a refused send.
// Handshakes, context receipts and revocations must not wait behind old media.
function sameVisibleFrame(a:Message,b:Message):boolean {
  return a.type==='wallpaper'&&b.type==='wallpaper'&&a.enabled===true&&b.enabled===true&&a.foreground===true&&b.foreground===true&&
    !!a.entry&&!!b.entry&&a.contextSeq===b.contextSeq&&a.appId===b.appId&&a.stateOwner===b.stateOwner&&a.stateRevision===b.stateRevision;
}
// A context receipt must not wait for a frame, or delay that frame or its
// revocation. All latest-value lanes share one retry timer, never media IO.
export class SteamWallpaperDelivery {
  private peer:MirrorPeer|null=null;
  private epoch=0;
  private ended=false;
  private slots=new Map<Channel,Slot>();
  private timer:RetryTimer|null=null;
  constructor(private port:Ports){}
  reset(peer:MirrorPeer|null){
    if(this.ended)return;
    ++this.epoch;
    this.peer=peer?{...peer}:null;
    const retired=this.slots;this.slots=new Map();this.cancelTimer();
    // Abort the receipt wait only. Native can already own the queued message.
    for(const slot of retired.values())slot.transport?.abort();
  }
  private cancelTimer(){const timer=this.timer;this.timer=null;if(timer!==null)this.port.cancel(timer.handle);}
  private coverContextReceipt(seq:unknown){
    const receipt=this.slots.get('context-receipt'), pending=receipt?.message.contextSeq;
    if(!receipt||typeof seq!=='number'||typeof pending!=='number'||pending>seq)return;
    // Do not free the in-flight slot; a newer receipt must coalesce behind it.
    receipt.acknowledged=receipt.version;clearRetry(receipt);
  }
  retireOlderContext(seq:number){
    this.coverContextReceipt(seq-1);
    const frame=this.slots.get('frame'),previous=frame?.message;
    // A new context invalidates old foreground output, including empty frames.
    // Keep the in-flight slot fenced and leave revocations/Ready alone.
    if(frame&&previous?.type==='wallpaper'&&previous.enabled===true&&previous.foreground===true&&
       typeof previous.contextSeq==='number'&&previous.contextSeq<seq){
      frame.acknowledged=frame.version;clearRetry(frame);
    }
    this.reconcileTimer();
  }
  // A precomputed signature must describe the entire message, including its owner and revision.
  put(channel:Channel,message:Message,force=false,signature?:string,current?:()=>boolean){
    if(this.ended||!this.peer)return;
    signature??=JSON.stringify(message);let slot=this.slots.get(channel);
    if(!force&&slot?.signature===signature&&slot.current?.()!==false)return;
    if(!slot){slot={message,signature,version:1,acknowledged:0,retryAt:null,attempt:0};this.slots.set(channel,slot);}
    else{if(slot.current?.()===false||!sameVisibleFrame(slot.message,message))clearRetry(slot);slot.message=message;slot.signature=signature;++slot.version;}
    slot.current=current;
    slot.retired=undefined;
    if(slot.retryAt===null)this.pump(slot);
    this.reconcileTimer();
  }
  hasPendingAdmission(){
    for(const slot of this.slots.values())if(slot.retired||slot.current&&slot.version!==slot.acknowledged)return true;
    return false;
  }
  private pump(slot:Slot){
    if(this.ended||!this.peer||slot.transport||slot.version===slot.acknowledged)return;
    if(slot.current?.()===false){retireAdmission(slot);return;}
    const transport=slot.transport=new AbortController();slot.retryAt=null;
    const epoch=this.epoch,peer=this.peer,version=slot.version,message=slot.message,current=slot.current;
    let attempted=false,accepted=false;
    void Promise.resolve().then(()=>{
      if(this.ended||epoch!==this.epoch||slot.version!==version||slot.acknowledged===version||current?.()===false)return false;
      attempted=true;return this.port.send(peer,message,transport.signal);
    }).then(value=>{accepted=value===true;}).catch(()=>{}).finally(()=>{
      if(this.ended||epoch!==this.epoch)return;
      slot.transport=undefined;
      if(current?.()===false){
        if(slot.version===version){retireAdmission(slot);}
      }else if(accepted){
        slot.acknowledged=Math.max(slot.acknowledged,version);
        clearRetry(slot);
        if(message.type==='wallpaper'||message.type==='wallpaper-ready')this.coverContextReceipt(message.contextSeq);
      }else if(slot.version!==slot.acknowledged&&attempted&&(slot.version===version||sameVisibleFrame(message,slot.message))){
        slot.retryAt=this.port.now()+retryDelays[slot.attempt];
        slot.attempt=Math.min(slot.attempt+1,retryDelays.length-1);
      }
      if(slot.version!==version&&slot.retryAt===null)this.pump(slot);
      this.reconcileTimer();
    });
  }
  private reconcileTimer(){
    let at=Infinity;
    for(const slot of this.slots.values())if(slot.retryAt!==null)at=Math.min(at,slot.retryAt);
    if(this.timer?.at===at)return;
    this.cancelTimer();
    if(at===Infinity)return;
    // Wake for the earliest lane without advancing any other lane's backoff.
    const retry:RetryTimer={at,handle:this.port.schedule(()=>{
      // A queued callback can outlive cancellation, even within the same peer.
      if(this.timer!==retry)return;
      this.timer=null;
      const now=this.port.now();
      for(const slot of this.slots.values())if(slot.retryAt!==null&&slot.retryAt<=now)this.pump(slot);
      this.reconcileTimer();
    },Math.max(0,Math.ceil(at-this.port.now())))};
    this.timer=retry;
  }
  stop(){if(this.ended)return;this.reset(null);this.ended=true;}
}
