// Passive display relay. Only original YMCC owners collect data and write controls.
import type { MirrorPeer, MirrorRequest } from './deckyMirrorRelay';
import { HUD_PROTOCOL, HUD_LEASE_MS, validHudStatus, type HudClientStatus, type HudFrame, type HudReady } from './monitorHudProtocol';
import { hudLayoutFields, hudFromUniformSnapshot, normalizeMonitorOutput, type HudData, type MonitorOutputPreferences } from './monitorHudModel';
import type { OutputAck, MonitorOutputCurrent } from './monitorOutputCoordinator';
import { hudDisplayWirePreferences, hudWireData } from './monitorHudWire';
export interface SteamHudRelayDeps {
  now():number;session():string;
  reply(connection:string,message:HudFrame|HudReady,current?:MonitorOutputCurrent):Promise<boolean>;
  sample():HudData;acquire():()=>void;
  setTimer(fn:()=>void,ms:number):unknown;clearTimer(id:unknown):void;
  statusChanged?():void;
  externalClock?:boolean;
  acquireClock?():()=>void;
}
export function createSteamHudRelay(deps:SteamHudRelayDeps) {
  let peer:MirrorPeer|null=null,status:HudClientStatus|null=null,session='',seq=0,operation=0,operationGame='';
  let hiddenKnown=false,absent=false,presenceRevision=0,revokedOperation=0;
  let wanted=false,confirmed=false,uncertain=false,disposed=false,prefs=normalizeMonitorOutput();
  let lastExternalPublish=-Infinity;
  let tick:unknown=null,releaseSample:(()=>void)|null=null;
  let pending:{operation:number;session:string;show:boolean;gameKey:string;timer:unknown;deadline:number;current?:MonitorOutputCurrent;checking?:boolean;releaseClock:()=>void;resolve:(ack:OutputAck)=>void}|null=null;
  const expired='MONITOR_OUTPUT_REQUEST_EXPIRED';
  const currentNow=async(current?:MonitorOutputCurrent)=>{try{return !current||await current();}catch{return false;}};
  const key=(s:HudClientStatus|null)=>s?.game?JSON.stringify(s.game):'';
  const notify=()=>{try{deps.statusChanged?.();}catch{}};
  const hello=(snapshotRefresh?:false)=>{
    if(peer&&!disposed)void deps.reply(peer.connection,{type:'hud-ready',protocol:HUD_PROTOCOL,runId:peer.runId,
      ...(snapshotRefresh===false?{snapshotRefresh}:{})}).catch(()=>false);
  };
  const available=()=>!absent&&!!peer&&status?.capable===true&&!!status.game&&!disposed;
  function cancelTick(){if(tick!==null)deps.clearTimer(tick);tick=null;}
  function stopSample(){cancelTick();releaseSample?.();releaseSample=null;}
  function settle(ack:OutputAck){if(!pending)return;const own=pending;pending=null;deps.clearTimer(own.timer);own.releaseClock();own.resolve(ack);}
  function expire(reason='Steam HUD 原生窗口回执超时；没有开启另一输出。') {
    if(!pending)return;
    revokedOperation=pending.operation;uncertain=!absent&&(uncertain||pending.show||confirmed);confirmed=false;
    settle({confirmed:false,reason});wanted=false;stopSample();
    // Revocation is best effort; never promote it to a confirmed hide.
    void publish().catch(()=>false);notify();
  }
  function expireIfDue(){if(!pending||deps.now()<pending.deadline)return false;expire();return true;}
  async function publish(cleanup=false) {
    const own=peer;if(!own||disposed)return false;
    const attempt=pending,at=operation,ownSession=session,show=wanted,current=cleanup?undefined:attempt?.current;
    if(current){
      const valid=await currentNow(current);
      if(disposed||peer!==own||pending!==attempt||operation!==at||session!==ownSession||wanted!==show)return false;
      if(!valid){expire(expired);return false;}
    }
    if(!cleanup&&expireIfDue())return false;
    const data=wanted?deps.sample():hudFromUniformSnapshot(null,deps.now(),null,false);
    const frame:HudFrame={type:'hud',protocol:HUD_PROTOCOL,runId:own.runId,session,seq:++seq,operation,show:wanted,
      expiresAt:deps.now()+HUD_LEASE_MS,game:status?.game??null,preferences:hudDisplayWirePreferences(prefs),data:hudWireData(data,prefs)};
    if(frame.data.source!=='ymcc-uniform')throw Error('Fixture is forbidden in product HUD relay');
    if(!cleanup&&expireIfDue())return false;
    lastExternalPublish=deps.now();const accepted=await deps.reply(own.connection,frame,current);
    if(current){
      const valid=await currentNow(current);
      if(disposed||peer!==own||operation!==at||session!==ownSession)return false;
      if(!valid){if(pending===attempt)expire(expired);return false;}
    }
    return accepted;
  }
  function pulse(){
    cancelTick();if(!peer||disposed||!wanted&&!pending)return;
    void publish().catch(()=>false);
    if(!deps.externalClock&&(wanted||pending))tick=deps.setTimer(pulse,1000); // one lease/transport tick, NEVER a hardware read
  }
  function checkPending(){
    const attempt=pending;if(!attempt?.current||attempt.checking)return;
    attempt.checking=true;
    void currentNow(attempt.current).then(valid=>{if(pending===attempt&&!valid)expire(expired);}).finally(()=>{attempt.checking=false;});
  }
  const api={
    connected(value:MirrorPeer){
      if(disposed||!/^\d{1,20}$/.test(value.connection)||!/^[a-f0-9]{32}$/.test(value.runId))return;
      if(value.connected===false){if(peer?.connection!==value.connection||peer.runId!==value.runId)return;
        peer=null;status=null;hiddenKnown=false;uncertain=uncertain||confirmed||!!pending?.show;confirmed=false;wanted=false;stopSample();settle({confirmed:false,reason:'Steam HUD 连接断开；未宣称旧窗口已隐藏。'});notify();return;}
      if(peer?.connection===value.connection&&peer.runId===value.runId)return;
      if(peer){uncertain=uncertain||confirmed;stopSample();settle({confirmed:false,reason:'Steam HUD 会话已变更。'});}
      peer={...value};absent=false;hiddenKnown=false;status=null;confirmed=false;wanted=false;session='';seq=0;hello();notify();
    },
    request(event:MirrorRequest){
      const attempt=pending,own=peer,current=attempt?.current;
      if(!current){acceptRequest(event);return;}
      if(!own||event.connection!==own.connection||event.runId!==own.runId)return;
      const snapshot=structuredClone(event);
      void currentNow(current).then(valid=>{
        if(disposed||pending!==attempt||peer!==own)return;
        if(!valid){expire(expired);return;}
        acceptRequest(snapshot);
      });
    },
    advance(){
      checkPending();
      expireIfDue();
      if(deps.externalClock&&deps.now()-lastExternalPublish>=(hudLayoutFields(prefs.ymcc).frametimeGraph?200:1000))pulse();
    },
    clockUnavailable(reason:string){
      if(pending){expire(reason);return;}
      if(!wanted)return;
      uncertain=uncertain||confirmed;confirmed=false;wanted=false;stopSample();
      void publish().catch(()=>false);notify();
    },
    noteSteamPresence(value:boolean|null){
      const wasAbsent=absent,presence=++presenceRevision;absent=value===false;
      if(absent){
        hiddenKnown=true;confirmed=false;uncertain=false;wanted=false;stopSample();status=null;
        const attempt=pending;
        if(attempt?.current){void currentNow(attempt.current).then(valid=>{
          // Absence from a retired observation cannot prove closure after Steam returns.
          if(pending!==attempt||presence!==presenceRevision||!absent||expireIfDue())return;
          settle({confirmed:valid&&!attempt.show,reason:!valid?expired:attempt.show?'Steam 已退出，未完成显示。':undefined});
        });}
        else if(!expireIfDue())settle({confirmed:pending?.show!==true,reason:pending?.show?'Steam 已退出，未完成显示。':undefined});
      }
      else if(wasAbsent){hiddenKnown=false;}
      notify();
    },
    preferencesReady:()=>hello(false),available,visible:()=>confirmed||uncertain||!hiddenKnown,
    bindingKey:()=>peer&&status?.game&&!absent?JSON.stringify([peer.connection,peer.runId,status.game]):null,
    recoveryGameKey:()=>JSON.stringify(status?.game??null),
    state:():'shown'|'hidden'|'unknown'=>confirmed?'shown':uncertain||!hiddenKnown?'unknown':'hidden',
    async setVisible(show:boolean,preferences:MonitorOutputPreferences,current?:MonitorOutputCurrent):Promise<OutputAck>{
      if(current&&!await currentNow(current))return {confirmed:false,reason:expired};
      return beginVisible(show,preferences,current);
    },
    updateAppearance(value:MonitorOutputPreferences){
      if(!wanted||disposed)return;
      // Selection/master are drafts until the exclusive coordinator applies.
      prefs={...prefs,ymcc:normalizeMonitorOutput(value).ymcc};
    },
    dispose(){if(disposed)return;wanted=false;void publish(true).catch(()=>false);disposed=true;stopSample();settle({confirmed:false,reason:'YMCC HUD 所有者已关闭。'});peer=null;status=null;},
    inspect(){return {connected:!!peer,available:available(),wanted,confirmed,uncertain,hiddenKnown,absent,operation,session,pending:!!pending,tick:tick!==null,sampleOwned:!!releaseSample,status:status?structuredClone(status):null};},
  };
  function acceptRequest(event:MirrorRequest){
      if(disposed||!peer||event.connection!==peer.connection||event.runId!==peer.runId||event.request.runId!==peer.runId)return;
      if(event.request.command!=='hud.status'&&event.request.command!=='hud.ack'||!validHudStatus(event.request.status))return;
      const next=event.request.status;
      if(event.request.command==='hud.status'){
        const changed=key(status)!==key(next);status=next;
        if(next.hiddenConfirmed){hiddenKnown=true;confirmed=false;uncertain=false;}else if(next.shown||!next.hiddenConfirmed)uncertain=true;
        if(changed&&wanted){wanted=false;stopSample();settle({confirmed:false,reason:'Steam 当前游戏身份改变；旧输出已撤销。'});}
        notify();return;
      }
      // Revocation reuses the operation, and ACKs carry no frame sequence. Neither a
      // duplicate nor an ACK for best-effort cleanup is proof of a completed hide.
      if(next.operation===revokedOperation)return;
      if(!pending){
        if(next.session!==session||next.operation!==operation||event.request.ok!==true||next.shown!==wanted||wanted&&key(next)!==operationGame||!wanted&&!next.hiddenConfirmed)return;
        status=next;hiddenKnown=!wanted;confirmed=wanted;uncertain=false;notify();return;
      }
      if(next.operation!==pending.operation||next.session!==pending.session||expireIfDue())return;
      status=next;
      const good=event.request.ok===true&&next.shown===pending.show&&(pending.show?key(next)===pending.gameKey:next.hiddenConfirmed);
      hiddenKnown=good&&!next.shown;confirmed=good&&next.shown;uncertain=!good&&!next.hiddenConfirmed;
      settle({confirmed:good,reason:good?undefined:next.reason||'Steam 原生 HUD 窗口未确认。'});
      if(!good||!wanted){wanted=false;stopSample();}notify();
  }
  function beginVisible(show:boolean,preferences:MonitorOutputPreferences,current?:MonitorOutputCurrent):Promise<OutputAck>{
      if(!disposed&&!show&&absent){wanted=false;stopSample();confirmed=false;uncertain=false;hiddenKnown=true;return Promise.resolve({confirmed:true});}
      if(disposed||pending)return Promise.resolve({confirmed:false,reason:'Steam HUD 正在切换或已释放。'});
      if(!peer)return Promise.resolve({confirmed:!show&&(absent||hiddenKnown&&!confirmed&&!uncertain),reason:show?'Steam 插件尚未连接。':uncertain?'旧 Steam HUD 隐藏状态不确定。':undefined});
      if(show&&!available())return Promise.resolve({confirmed:false,reason:'当前游戏没有就绪的 Steam 叠加层承载。'});
      if(!session)session=deps.session();
      if(!/^[a-zA-Z0-9-]{16,80}$/.test(session))throw Error('Invalid product HUD session');
      let releaseClock:()=>void;
      try{releaseClock=deps.acquireClock?.()??(()=>{});}catch{return Promise.resolve({confirmed:false,reason:'原生 HUD 时钟不可用。'});}
      prefs=normalizeMonitorOutput(preferences);wanted=show;
      try{if(show){prefs={...prefs,output:'ymcc',enabled:true};if(!releaseSample)releaseSample=deps.acquire();}}
      catch{releaseClock();wanted=false;stopSample();return Promise.resolve({confirmed:false,reason:'统一监控数据源不可用。'});}
      const ownOperation=++operation;operationGame=key(status);
      return new Promise(resolve=>{
        const deadline=deps.now()+12000;
        const timer=deps.setTimer(()=>{if(pending?.operation===ownOperation)expire();},12000);
        pending={operation:ownOperation,session,show,gameKey:key(status),timer,deadline,current,releaseClock,resolve};pulse();
      });
  }
  return api;
}
