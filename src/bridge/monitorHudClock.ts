// One 1Hz native display clock, independently leased by samples AND control operations.
// Acquiring this clock never acquires sensors, reads hardware, or enumerates games.
type HudClockPowerScope=readonly [number,number,number];
export interface HudClockDeps {
  nonce():string;now():number;publicationRevision():number|undefined;
  currentPowerKey():string|null;
  invoke<T>(command:string,args:Record<string,unknown>,signal?:AbortSignal):Promise<T>;
  setTimer(fn:()=>void,ms:number):unknown;clearTimer(id:unknown):void;
  pulse(snapshot:unknown,current:()=>boolean):void;failed(reason:string):void;
}
export function createHudClock(deps:HudClockDeps) {
  type Lease={nonce:string;enabled:boolean;failed:boolean;startDeadline:number;startTimer:unknown;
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
    retireAck(own);
  }
  function fail(own:Lease,reason:string) {
    if(!owns(own))return;
    own.failed=true;clear(own);disable(own.nonce);
    try{deps.failed(reason);}catch{}
  }
  function enabled(own:Lease) {
    own.enabled=true;if(own.startTimer!==null)deps.clearTimer(own.startTimer);own.startTimer=null;
  }
  function renew(own:Lease) {
    lastAckAt=deps.now();
    const ack={deadline:lastAckAt+3000,timer:null as unknown,controller:new AbortController()};own.ack=ack;
    ack.timer=deps.setTimer(()=>{if(own.ack===ack)fail(own,'原生 HUD 时钟续期回执超时。');},3000);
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
  function start() {
    if(current||!users||ended||powerScope===null||powerKey===null||deps.currentPowerKey()!==powerKey)return;
    const nonce=deps.nonce();if(!/^[a-zA-Z0-9-]{16,80}$/.test(nonce))throw Error('Invalid native HUD clock nonce');
    const own:Lease={nonce,enabled:false,failed:false,startDeadline:deps.now()+3000,startTimer:null,ack:null};
    current=own;lastAckAt=-Infinity;
    own.startTimer=deps.setTimer(()=>fail(own,'原生 HUD 时钟启用超时。'),3000);
    void deps.invoke<boolean>('monitor.hudPulse.set',{enabled:true,nonce,powerScope,powerPublicationRevision:deps.publicationRevision()}).then(ok=>{
      if(!owns(own)){if(ok)disable(nonce);return;}
      // A timely native pulse may already have satisfied startup independently.
      if(!own.enabled&&deps.now()>=own.startDeadline){fail(own,'原生 HUD 时钟启用超时。');return;}
      if(ok)enabled(own);else fail(own,'原生 HUD 时钟启用失败。');
    }).catch(()=>fail(own,'原生 HUD 时钟启用未确认。'));
  }
  return {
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
      if(!owns(own)||own.ack||deps.now()-lastAckAt<1000)return true;
      renew(own);
      return true;
    },
    dispose(){if(ended)return;ended=true;retire();},
    inspect:()=>({users:ended?0:users,nonce:current?.nonce??null,enabled:current?.enabled??false,failed:current?.failed??false}),
  };
}
