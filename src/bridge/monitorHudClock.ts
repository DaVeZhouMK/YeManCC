// One 1Hz native display clock, independently leased by samples AND control operations.
// Acquiring this clock never acquires sensors, reads hardware, or enumerates games.
type HudClockPowerScope=readonly [number,number,number];
export interface HudClockDeps {
  nonce():string;now():number;publicationRevision():number|undefined;
  currentPowerKey():string|null;
  confirmPowerPublication?(signal:AbortSignal):Promise<void>;
  invoke<T>(command:string,args:Record<string,unknown>,signal?:AbortSignal):Promise<T>;
  setTimer(fn:()=>void,ms:number):unknown;clearTimer(id:unknown):void;
  pulse(snapshot:unknown,current:()=>boolean):void;failed(reason:string):void;
}
const HUD_RESPONSE_MS=5000;
export function createHudClock(deps:HudClockDeps) {
  type Lease={nonce:string;enabled:boolean;failed:boolean;startDeadline:number;startTimer:unknown;confirmation:{controller:AbortController;publication:number}|null;
    ack:{deadline:number;timer:unknown;controller:AbortController}|null};
  let current:Lease|null=null,ended=false,lastAckAt=-Infinity,users=0;
  let powerScope:HudClockPowerScope|null=null, powerKey:string|null=null;
  const owns=(own:Lease)=>current===own&&!own.failed&&!ended&&powerKey!==null&&deps.currentPowerKey()===powerKey;
  function disable(nonce:string) {void deps.invoke('monitor.hudPulse.set',{enabled:false,nonce}).catch(()=>{});}
  function retireAck(own:Lease) {
    const ack=own.ack;own.ack=null;
    if(ack){deps.clearTimer(ack.timer);ack.controller.abort();}
  }
  function clear(own:Lease) {
    if(own.startTimer!==null)deps.clearTimer(own.startTimer);own.startTimer=null;
    const confirmation=own.confirmation;own.confirmation=null;confirmation?.controller.abort();
    retireAck(own);
  }
  function fail(own:Lease,reason:string) {
    if(!owns(own))return;
    own.failed=true;clear(own);disable(own.nonce);
    try{deps.failed(reason);}catch{}
  }
  function enabled(own:Lease) {
    own.enabled=true;if(own.startTimer!==null)deps.clearTimer(own.startTimer);own.startTimer=null;
    const confirmation=own.confirmation;own.confirmation=null;confirmation?.controller.abort();
  }
  function renew(own:Lease) {
    lastAckAt=deps.now();
    const ack={deadline:lastAckAt+HUD_RESPONSE_MS,timer:null as unknown,controller:new AbortController()};own.ack=ack;
    ack.timer=deps.setTimer(()=>{if(own.ack===ack)fail(own,'原生 HUD 时钟续期回执超时。');},HUD_RESPONSE_MS);
    void deps.invoke<boolean>('monitor.hudPulse.ack',{nonce:own.nonce},ack.controller.signal).then(ok=>{
      if(!owns(own)||own.ack!==ack)return;
      // A reply can be dequeued before an overdue browser timeout callback.
      if(deps.now()>=ack.deadline){fail(own,'原生 HUD 时钟续期回执超时。');return;}
      deps.clearTimer(ack.timer);own.ack=null;
      if(!ok)fail(own,'原生 HUD 时钟续期失败。');
    }).catch(()=>{if(own.ack===ack)fail(own,'原生 HUD 时钟续期未确认。');});
  }
  function retire() {
    const own=current;current=null;
    if(own){clear(own);disable(own.nonce);}
  }
  function start(retry?:{deadline:number}) {
    if(current||!users||ended||powerScope===null||powerKey===null||deps.currentPowerKey()!==powerKey)return;
    const nonce=deps.nonce();if(!/^[a-zA-Z0-9-]{16,80}$/.test(nonce))throw Error('Invalid native HUD clock nonce');
    const publication=deps.publicationRevision();
    const own:Lease={nonce,enabled:false,failed:false,startDeadline:retry?.deadline??deps.now()+HUD_RESPONSE_MS,startTimer:null,confirmation:null,ack:null};
    current=own;lastAckAt=-Infinity;
    const remaining=own.startDeadline-deps.now();
    if(remaining<=0){fail(own,'原生 HUD 时钟启用超时。');return;}
    own.startTimer=deps.setTimer(()=>fail(own,'原生 HUD 时钟启用超时。'),remaining);
    void deps.invoke<boolean>('monitor.hudPulse.set',{enabled:true,nonce,powerScope,powerPublicationRevision:publication}).then(async ok=>{
      if(!owns(own)){if(ok)disable(nonce);return;}
      // A timely native pulse may already have satisfied startup independently.
      if(!own.enabled&&deps.now()>=own.startDeadline){fail(own,'原生 HUD 时钟启用超时。');return;}
      if(ok){enabled(own);return;}
      // Enable needs an exact publication, but pulses and ACKs are operation-scoped.
      // Only an explicit refusal may retry, once, without extending the original deadline.
      if(ok===false&&!own.enabled&&!retry&&publication!==undefined){
        if(deps.publicationRevision()===publication&&deps.confirmPowerPublication){
          // Native can reject the old revision before WebView receives the new publication.
          const confirmation=own.confirmation={controller:new AbortController(),publication};
          try{await deps.confirmPowerPublication(confirmation.controller.signal);}
          catch{/* The shared owner may still receive a broadcast while the read is pending. */}
          if(!owns(own))return;
          own.confirmation=null;
          if(own.enabled)return;
          if(deps.now()>=own.startDeadline){fail(own,'原生 HUD 时钟启用超时。');return;}
        }
        const latest=deps.publicationRevision();
        if(latest!==undefined&&latest>publication){
          retire();start({deadline:own.startDeadline});return;
        }
      }
      fail(own,'原生 HUD 时钟启用失败。');
    }).catch(()=>fail(own,'原生 HUD 时钟启用未确认。'));
  }
  return {
    observeReadyPublication() {
      const own=current;
      if(!own||!owns(own)||!own.confirmation)return;
      const latest=deps.publicationRevision();
      if(latest!==undefined&&latest>own.confirmation.publication){
        // The shared broadcast already supplied the publication this read was waiting for.
        own.confirmation.controller.abort();
      }
    },
    setPower(scope:HudClockPowerScope|null,key:string|null) {
      if(ended||powerKey===key)return;
      powerScope=scope;powerKey=key;
      // Logical subscriptions may persist across sleep. Transport nonce,
      // deadlines and all in-flight work never cross the admission boundary.
      retire();start();
    },
    acquire() {
      if(ended||current?.failed)throw Error('原生 HUD 时钟不可用。');
      ++users;try{start();}catch(error){--users;throw error;}
      let released=false;return()=>{
        if(released)return;released=true;
        if(--users===0)retire();
      };
    },
    accept(event:{nonce:string;snapshot:unknown;expired?:boolean}) {
      const own=current;if(!own||!owns(own)||event.nonce!==own.nonce)return false;
      if(event.expired===true){fail(own,'原生 HUD 时钟租约已过期。');return false;}
      if(!own.enabled){
        if(deps.now()>=own.startDeadline){fail(own,'原生 HUD 时钟启用超时。');return false;}
        // A nonce-bound native tick is proof the timer is running, even if its
        // enable receipt is late. It cannot revive a failed/released generation.
        enabled(own);
      }
      if(own.ack&&deps.now()>=own.ack.deadline){fail(own,'原生 HUD 时钟续期回执超时。');return false;}
      deps.pulse(event.snapshot,()=>owns(own));
      if(!owns(own)||own.ack)return true;
      const elapsed=deps.now()-lastAckAt;
      if(elapsed>=0&&elapsed<1000)return true;
      renew(own);
      return true;
    },
    dispose(){if(ended)return;ended=true;retire();},
    inspect:()=>({users:ended?0:users,nonce:current?.nonce??null,enabled:current?.enabled??false,failed:current?.failed??false}),
  };
}
