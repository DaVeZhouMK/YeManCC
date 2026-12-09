// Two carriers remain subroutes of ONE YMCC output. Default desktop visibility
// never queries Steam. Steam preference is explicit; an unknown close is not a hide.
import { normalizeMonitorOutput, type MonitorOutputPreferences } from './monitorHudModel';
import type { OutputAck,MonitorOutputCurrent } from './monitorOutputCoordinator';
export interface HudCarrierPort {available(scope?:AbortSignal):Promise<boolean>|boolean;visible():boolean;state?():'shown'|'hidden'|'unknown';setVisible(show:boolean,prefs:MonitorOutputPreferences,current?:MonitorOutputCurrent):Promise<OutputAck>;}
export function createHudCarrierRouter(steam:HudCarrierPort&{bindingKey?():string|null},desktop:HudCarrierPort,policy:'steam-first'|'desktop-global'='steam-first'){
  let queue:Promise<unknown>=Promise.resolve(),active:'steam'|'desktop'|null=null,steamTouched=false;
  let fallbackBinding:string|null=null,fallbackRevision=0;
  let preferences=normalizeMonitorOutput();
  const portState=(port:HudCarrierPort)=>port.state?.()??(port.visible()?'shown':'hidden');
  async function kind(prefs:MonitorOutputPreferences=preferences,scope?:AbortSignal){
    if(scope?.aborted)return null;
    if(policy==='steam-first'){
      if(await steam.available(scope))return scope?.aborted?null:'steam';
    }else if(prefs.ymccCarrier==='steam-preferred'&&!(fallbackBinding&&fallbackBinding===steam.bindingKey?.())){
      try{if(await steam.available(scope)&&portState(steam)!=='unknown')return scope?.aborted?null:'steam';}catch{/* Unavailable Steam must not veto a usable desktop. */}
    }
    return !scope?.aborted&&await desktop.available(scope)&&!scope?.aborted?'desktop':null;
  }
  async function apply(show:boolean,raw:MonitorOutputPreferences,current?:MonitorOutputCurrent):Promise<OutputAck>{
    const requireCurrent=async()=>{if(current&&!await current())throw Error('MONITOR_OUTPUT_REQUEST_EXPIRED');};
    const owned=<T>(operation:()=>Promise<T>):Promise<T>=>current?(async()=>{await requireCurrent();const result=await operation();await requireCurrent();return result;})():operation();
    await requireCurrent();preferences=normalizeMonitorOutput(raw);
    const destination=show?await owned(()=>kind(preferences)):null;
    if(show&&!destination)return {confirmed:false,reason:'原生监控输出承载暂不可用。'};
    // An untouched/unknown Steam plugin cannot veto the default global desktop.
    // Once this owner attempted Steam, it must reclaim that exact carrier first.
    const includeSteam=policy==='steam-first'||steamTouched||destination==='steam';
    if(includeSteam)steamTouched=true;
    const carriers:ReadonlyArray<readonly ['steam'|'desktop',HudCarrierPort]>=includeSteam?[['steam',steam],['desktop',desktop]]:[['desktop',desktop]];
    const stillHidden=()=>carriers.every(([,carrier])=>portState(carrier)==='hidden');
    const closureLost={confirmed:false,reason:'旧监控窗口的关闭状态已变化；没有开启新窗口。'};
    if(!show){
      // Closing has no new carrier to enable. Reclaim the known active owner
      // first, then attempt the other touched carrier even if an ACK is lost.
      const closing=includeSteam&&active!=='steam'?[...carriers].reverse():carriers;
      const failures:string[]=[];
      for(const [name,carrier]of closing){
        try{
          const ack=await owned(()=>carrier.setVisible(false,preferences,current));
          if(!ack.confirmed){failures.push(ack.reason||name+' 旧窗口关闭未确认。');continue;}
          if(active===name)active=null;
        }catch(error){failures.push(String(error instanceof Error?error.message:error)||name+' 旧窗口关闭异常。');}
      }
      if(failures.length)return {confirmed:false,reason:failures.join('；')};
      if(!stillHidden())return closureLost;
      steamTouched=false;return {confirmed:true};
    }
    for(const [name,carrier]of carriers){
      const ack=await owned(()=>carrier.setVisible(false,preferences,current));
      if(!ack.confirmed)return {confirmed:false,reason:ack.reason??name+' 旧窗口关闭未确认。'};
      if(active===name)active=null;
    }
    const currentKind=await owned(()=>kind(preferences));
    // A disappeared Steam binding should fall back to the globally usable desktop,
    // not turn a ready desktop into a game prerequisite. Other changes stay guarded.
    const selected=policy==='desktop-global'&&destination==='steam'&&currentKind==='desktop'?'desktop':destination;
    if(currentKind!==selected)return {confirmed:false,reason:'监控承载在切换中改变；没有开启新窗口。'};
    const attemptedBinding=selected==='steam'?steam.bindingKey?.():null,attemptedRevision=fallbackRevision;
    let showStarted=false;
    const ack=await owned(async()=>{
      // An ACK may become stale during the other carrier's hide or an ownership await.
      if(!stillHidden())return closureLost;
      steamTouched=selected==='steam';showStarted=true;
      return (selected==='steam'?steam:desktop).setVisible(true,preferences,current);
    });
    if(ack.confirmed){active=selected;return ack;}
    if(!showStarted||policy!=='desktop-global'||selected!=='steam')return ack;
    // A failed create may still have made a real Steam popup. Never forge closure.
    const closed=await owned(()=>steam.setVisible(false,preferences,current));
    if(!closed.confirmed)return {confirmed:false,reason:'Steam HUD 失败且旧窗口关闭未确认；未叠开桌面窗口。'+(closed.reason??'')};
    if(!await owned(async()=>await desktop.available()))return {confirmed:false,reason:'Steam HUD 未显示，桌面载体也不可用。'};
    const fallback=await owned(async()=>{
      if(!stillHidden())return closureLost;
      steamTouched=false;return desktop.setVisible(true,preferences,current);
    });
    if(fallback.confirmed){
      // ACK/status churn must not close the confirmed desktop fallback to retry the same Steam binding.
      if(attemptedBinding&&attemptedRevision===fallbackRevision&&attemptedBinding===steam.bindingKey?.())fallbackBinding=attemptedBinding;
      active='desktop';return {confirmed:true,reason:'Steam 内部 HUD 未确认显示，已确认关闭并恢复全局桌面 HUD。'};
    }
    return {confirmed:false,reason:fallback.reason??'Steam HUD 未显示，桌面恢复未确认。'};
  }
  function state():'shown'|'hidden'|'unknown'{
    const values=(policy==='desktop-global'&&!steamTouched&&active!=='steam'?[desktop]:[steam,desktop]).map(portState);
    if(values.includes('unknown')||values.filter(v=>v==='shown').length>1)return 'unknown';
    return values.includes('shown')?'shown':'hidden';
  }
  return {available:async(prefs?:MonitorOutputPreferences,scope?:AbortSignal)=>!!await kind(prefs,scope),kind,state,
    resetSteamFallback(){fallbackBinding=null;++fallbackRevision;},
    visible:()=>policy==='desktop-global'&&!steamTouched&&active!=='steam'?desktop.visible():steam.visible()||desktop.visible(),active:()=>active,
    setVisible(show:boolean,prefs:MonitorOutputPreferences,current?:MonitorOutputCurrent){const snapshot=normalizeMonitorOutput(prefs);const result=queue.then(()=>apply(show,snapshot,current));queue=result.catch(()=>{});return result;}};
}
