import type { Router } from 'vue-router';
import { isRadialTestingEnabled } from './testingState';
import { invoke, isNativeRuntime, on } from '@/bridge/ipc';
import { powerLifecycle, shell, windowApi, type PowerLifecycleState } from '@/bridge/api';
import { captureKeyFeedbackPower, sendKeyFeedback } from '@/bridge/keyFeedback';
import { beginSharedPowerLifecycleReadback, getSharedPowerLifecycle, onSharedPowerLifecycle, isSharedPowerLifecycleAdmitted, sharedPowerWriteScope, type SharedPowerLifecycleSnapshot } from '@/bridge/powerLifecycleState';
import { getSettingsGeneration } from '@/bridge/settingsRepository';
import { onPowerSourceNotification } from '@/bridge/powerSource';
import { getContinuousPerformanceSnapshot, updateContinuousPerformanceControls } from '@/bridge/performanceSchedule';
import { getTdpExecutionCapability } from '@/bridge/yeman';
import type { ContinuousPerformanceSnapshot } from '@/bridge/performanceControls';
import { emptyTdp, findRadialItem, type RadialSettings, type TdpDraft } from './model';
import { loadRadialSettings } from './settings';
import { createRadialTouchDemand } from './touchDemand';
import { isRadialLevelAction, isRadialPercent, RADIAL_LEVELS, type RadialLevelAction, type RadialLevelValues } from './levels';
interface LevelObservation { value: number; source: string }
interface LevelReceipt { value?: unknown; source?: unknown; ok?: boolean; muted?: boolean; saved?: boolean }
const levelObservation=(result:LevelReceipt):LevelObservation|null=>
  isRadialPercent(result?.value)&&typeof result.source==='string'&&result.source.length>0?{value:result.value,source:result.source}:null;
import { emptyRadialUtilities, isUtilityGroup, type RadialUtilities, type RadialUtilityGroup } from './utilities';
import { createLocalRadialUtilityActions } from './utilitiesHost';
import { emptyRadialInput, isRadialInputField, type RadialInputFrame } from './input';
import { createLocalRadialInputActions } from './inputHost';
import { emptyRadialFan, isRadialFanChoice, type RadialFanFrame } from './fan';
import { createLocalRadialFanActions } from './fanHost';
import { onFanMirrorDisplay, onFanMirrorUiGate } from '@/bridge/deckyFanDisplay';
import { emptyRadialPerformance, radialPerformanceFrame, applyRadialPerformance, radialTdpWriteConfirmed, sameRadialPerformanceOwner, type RadialPerformanceFrame, type RadialPerformanceIntent } from './performance';
interface Identity {wheelId:number;nonce:string}
interface PowerPeriod {powerGeneration:number;powerSuspendSerial:number}
interface PowerAdmission extends PowerPeriod {admissionRevision:number}
interface SummonRead extends PowerAdmission {controller:AbortController}
interface SummonRequest extends Partial<PowerPeriod> {source?:string;x?:number;y?:number;issuedAt?:number;expiresAt?:number;powerNotificationSequence?:number;powerPublicationRevision?:number;nativeDocument?:string}
interface Session extends Identity, PowerAdmission {summonIssuedAt:number;nativeDocument:string;settings:RadialSettings;generation:number;tdp:TdpDraft;performance:RadialPerformanceFrame;fan:RadialFanFrame;powerRead:AbortController;input:RadialInputFrame;utilities:RadialUtilities;levels:RadialLevelValues;levelSources:Partial<Record<RadialLevelAction,string>>;snapshot?:ContinuousPerformanceSnapshot;pending:boolean;seen:Set<string>}
const periodAdmitted=(period:PowerPeriod,power:SharedPowerLifecycleSnapshot)=>isSharedPowerLifecycleAdmitted(power)&&!!power.inputReady&&
  power.generation===period.powerGeneration&&power.suspendSerial===period.powerSuspendSerial;
const admissionCurrent=(admission:PowerAdmission,power:SharedPowerLifecycleSnapshot)=>periodAdmitted(admission,power)&&
  admission.admissionRevision===(power.admissionRevision??0);
function readbackAdmitted(admission:PowerAdmission,power:PowerLifecycleState):boolean {
  const shared=getSharedPowerLifecycle();
  return !!shared&&shared.known===true&&power.known===true&&admissionCurrent(admission,shared)&&
    periodAdmitted(admission,power)&&power.observedNotificationSequence!==undefined&&
    power.observedNotificationSequence===shared.observedNotificationSequence&&
    power.publicationRevision!==undefined&&power.publicationRevision===shared.publicationRevision;
}
const newerPeriod=(next:PowerPeriod,prior:PowerPeriod)=>next.powerGeneration>=prior.powerGeneration&&next.powerSuspendSerial>=prior.powerSuspendSerial&&
  (next.powerGeneration>prior.powerGeneration||next.powerSuspendSerial>prior.powerSuspendSerial);
const pageRoutes:Readonly<Record<string,string>>={'page.schedule':'/schedule','page.fan':'/fan','page.monitor':'/rtss','page.settings':'/settings','page.radial':'/radial'};
/** Main-document action owner. The overlay imports neither this file nor the
 * scheduler/settings tree, so there is only one performance scheduling owner. */
export function startRadialHost(router:Router){
  if (!isRadialTestingEnabled()) return { stop() {} };
  let ended=false,epoch=0,opening:SummonRead|null=null,summonProbe:SummonRead|null=null,session:Session|null=null;
  let observedNotificationSequence:number|undefined;
  // The host can remain admitted while the wheel is closed. Only an actual
  // session owns the existing two-second keep-alive and its pending read.
  let heartbeat:ReturnType<typeof setInterval>|null=null;
  let heartbeatRequest:{session:Session;controller:AbortController}|null=null;
  function stopHeartbeat(){
    if(heartbeat!==null)clearInterval(heartbeat);
    heartbeat=null;
    const request=heartbeatRequest;heartbeatRequest=null;
    request?.controller.abort();
  }
  function startHeartbeat(s:Session){
    stopHeartbeat();
    heartbeat=setInterval(()=>{
      if(ended||session!==s||heartbeatRequest)return;
      const request={session:s,controller:new AbortController()};heartbeatRequest=request;
      void invoke<boolean>('radial.keepAlive',identity(s),{timeoutMs:2000,signal:request.controller.signal}).then(ok=>{
        if(ended||session!==s)return;
        if(!ok){void close();return;}
        void refreshFan(s);void refreshInput(s);void refreshUtility(s,'monitor.templates');void refreshUtility(s,'steam.controls');
      }).catch(()=>{if(!ended&&session===s)void close();}).finally(()=>{
        if(heartbeatRequest===request)heartbeatRequest=null;
      });
    },2000);
  }

  const fanActions=createLocalRadialFanActions(()=>!ended);
  const inputActions=createLocalRadialInputActions(()=>!ended);
  const utilityActions=createLocalRadialUtilityActions(()=>!ended);
  const utilityCheckpoint=(s:Session,expiresAt?:number)=>{if(ended||session!==s||s.generation!==getSettingsGeneration()||expiresAt!==undefined&&expiresAt<=Date.now())throw Error('菜单操作会话已结束或过期');};
  async function refreshUtility(s:Session,group:RadialUtilityGroup,force=false){if(s.pending)return;const signal=s.powerRead.signal;
    try{const next=await utilityActions.read(group,()=>{checkPowerRead(signal);utilityCheckpoint(s);},force,load=>readPower(signal,load));
      if(session!==s||s.pending||next.sourceRevision===s.utilities[group].sourceRevision)return;s.utilities[group]=next;
    }catch(e){if(session!==s||signal.aborted)return;s.utilities[group]={...emptyRadialUtilities()[group],notice:(e as Error).message};}
    if(session===s&&!s.pending&&!signal.aborted)await invoke('radial.frame',{...identity(s),frame:frame(s)},{timeoutMs:2500}).catch(()=>{if(session===s&&!signal.aborted)void close();});
  }
  const inputCheckpoint=(s:Session,expiresAt?:number)=>{if(ended||session!==s||s.generation!==getSettingsGeneration()||expiresAt!==undefined&&expiresAt<=Date.now())throw Error('输入操作会话已结束或过期');};
  async function refreshInput(s:Session){if(s.pending)return;const signal=s.powerRead.signal;
    try{const next=await inputActions.read(()=>{checkPowerRead(signal);inputCheckpoint(s);},load=>readPower(signal,load));
      if(session!==s||s.pending||next.sourceRevision===s.input.sourceRevision)return;s.input=next;
    }catch(e){if(session!==s||signal.aborted)return;s.input={...emptyRadialInput(),notice:(e as Error).message};}
    if(session===s&&!s.pending&&!signal.aborted)await invoke('radial.frame',{...identity(s),frame:frame(s)},{timeoutMs:2500}).catch(()=>{if(session===s&&!signal.aborted)void close();});
  }
  const fanCheckpoint=(s:Session,expiresAt?:number)=>{if(ended||session!==s||s.generation!==getSettingsGeneration()||expiresAt!==undefined&&expiresAt<=Date.now())throw Error('风扇操作会话已结束或过期');};
  const powerChanged=()=>Error('电源状态已变化，请重新操作。');
  const checkPowerRead=(signal:AbortSignal)=>{if(signal.aborted)throw powerChanged();};
  async function readPower<T>(signal:AbortSignal,load:(signal:AbortSignal)=>Promise<T>):Promise<T>{
    checkPowerRead(signal);
    let abort!:()=>void;
    const retired=new Promise<never>((_,reject)=>{abort=()=>reject(powerChanged());});
    signal.addEventListener('abort',abort,{once:true});
    try{const value=await Promise.race([retired,load(signal)]);checkPowerRead(signal);return value;}
    finally{signal.removeEventListener('abort',abort);}
  }
  async function refreshFan(s:Session){if(s.pending)return;try{const next=await fanActions.read(()=>fanCheckpoint(s));if(session!==s||s.pending||next.sourceRevision===s.fan.sourceRevision)return;s.fan=next;}catch(e){if(session!==s)return;s.fan={...emptyRadialFan(),notice:(e as Error).message};}
    if(session===s&&!s.pending)await invoke('radial.frame',{...identity(s),frame:frame(s)},{timeoutMs:2500}).catch(()=>{if(session===s)void close();});
  }
  const frame=(s:Session)=>({settings:s.settings,tdp:s.tdp,performance:s.performance,fan:s.fan,input:s.input,utilities:s.utilities,levels:s.levels,feedback:s.settings.feedback});
  const matches=(data:Identity)=>!!session&&session.wheelId===data.wheelId&&session.nonce===data.nonce;
  const identity=(s:Identity)=>({wheelId:s.wheelId,nonce:s.nonce});
  function retireSession(){const s=session;session=null;stopHeartbeat();s?.powerRead.abort();return s;}
  async function closeSession(userInitiated=false){const s=retireSession();if(s)await invoke('radial.close',{...identity(s),userInitiated},{timeoutMs:2500}).catch(()=>undefined);}
  function retireOpening(){++epoch;const old=opening;opening=null;old?.controller.abort();}
  function retireSummonProbe(){const old=summonProbe;summonProbe=null;old?.controller.abort();}
  async function close(userInitiated=false){retireOpening();retireSummonProbe();await closeSession(userInitiated);}
  const touchDemand=createRadialTouchDemand({current:getSharedPowerLifecycle,load:loadRadialSettings,
    send:args=>invoke('radial.configure',args,{timeoutMs:2500}),fault:error=>console.warn('[radial]',error)});
  const rememberLevel=(s:Session,action:RadialLevelAction,observed:LevelObservation|null)=>{
    s.levels[action]=observed?.value??null;
    s.levelSources[action]=observed?.source;
  };
  async function loadLevels(s:Session){
    const actions=new Set<RadialLevelAction>();
    for(const page of s.settings.pages)for(const item of page.items){
      if(!item.enabled)continue;
      if(isRadialLevelAction(item.action))actions.add(item.action);
      if(item.action==='submenu')for(const child of item.children??[])if(child.enabled&&isRadialLevelAction(child.action))actions.add(child.action);
    }
    if(!actions.size)return;
    const shared=getSharedPowerLifecycle(),powerScope=sharedPowerWriteScope(shared),powerPublicationRevision=shared?.publicationRevision;
    if(!shared||!admissionCurrent(s,shared)||!powerScope||powerPublicationRevision===undefined)return;
    const signal=s.powerRead.signal;
    await Promise.all([...actions].map(async action=>{
      const receipt=await invoke<LevelReceipt>('radial.level',{...identity(s),action,powerScope,powerPublicationRevision},{signal,timeoutMs:2500}).catch(()=>null);
      if(session===s&&!signal.aborted)rememberLevel(s,action,receipt&&levelObservation(receipt));
    }));
    if(session===s&&!signal.aborted)await invoke('radial.frame',{...identity(s),frame:frame(s)},{timeoutMs:2500}).catch(()=>{if(session===s)void close();});
  }
  async function loadTdp(s:Session){
    try{const capability=await getTdpExecutionCapability(true),snapshot=await getContinuousPerformanceSnapshot('effective');if(ended||session!==s)return;
      s.snapshot=snapshot;s.performance=radialPerformanceFrame(snapshot,capability,crypto.randomUUID());const min=Math.max(snapshot.hardwareMinimum,capability.minPL1),max=Math.min(snapshot.hardwareMaximum,capability.maxPL1,snapshot.bank?.tdpCeiling??0);
      s.tdp={available:capability.ready&&!!snapshot.side&&!!snapshot.bank&&min<=max,min,max,value:snapshot.bank?.tdp??min,label:(snapshot.identity.scope==='dedicated'?(snapshot.gameName||'游戏专属'):'全局')+' · '+(snapshot.side==='ac'?'接电':'电池'),reason:capability.ready?'当前电源或游戏策略不可调节':capability.error||'TDP 写入通道未就绪'};
    }catch(e){if(session!==s)return;s.tdp={...emptyTdp(),label:'TDP 不可用',reason:(e as Error).message};s.performance={...emptyRadialPerformance(),feedback:(e as Error).message};}
    if(session===s)await invoke('radial.frame',{...identity(s),frame:frame(s)},{timeoutMs:2500}).catch(()=>{if(session===s)void close();});
  }
  async function summon(data:SummonRequest){
    const exact=data.source==='settings',issuedPublication=data.powerPublicationRevision;
    if(ended||!isNativeRuntime||!Number.isSafeInteger(data.issuedAt)||!Number.isSafeInteger(data.expiresAt)||data.issuedAt!>Date.now()+500||data.expiresAt!<=Date.now()||data.expiresAt!-data.issuedAt!>5000||
      !Number.isSafeInteger(data.powerGeneration)||data.powerGeneration!<=0||!Number.isSafeInteger(data.powerSuspendSerial)||data.powerSuspendSerial!<0||
      !Number.isSafeInteger(data.powerNotificationSequence)||data.powerNotificationSequence!<0||
      (exact&&(!Number.isSafeInteger(issuedPublication)||issuedPublication!<=0))||
      typeof data.nativeDocument!=='string'||!/^[1-9]\d{0,19}$/.test(data.nativeDocument))return;
    const period={powerGeneration:data.powerGeneration!,powerSuspendSerial:data.powerSuspendSerial!};
    const issuedSequence=data.powerNotificationSequence;
    const sameSequence=(power:SharedPowerLifecycleSnapshot)=>power.observedNotificationSequence===issuedSequence;
    const sameSummon=(power:SharedPowerLifecycleSnapshot|null)=>!!power&&sameSequence(power)&&(!exact||power.publicationRevision===issuedPublication);
    if(session?.powerGeneration===period.powerGeneration&&session.powerSuspendSerial===period.powerSuspendSerial){
      // A queued toggle can predate this wheel even when the power period stayed the same.
      const snapshot=getSharedPowerLifecycle();
      if(data.nativeDocument!==session.nativeDocument||data.issuedAt!<session.summonIssuedAt||!snapshot||!sameSummon(snapshot)||!admissionCurrent(session,snapshot))return;
      if(exact){
        const owner=session,scope=sharedPowerWriteScope(snapshot);
        if(!scope||snapshot.scopeReadbackPending)return;
        const closed=await invoke<boolean>('radial.close',{...identity(owner),userInitiated:true,nativeDocument:data.nativeDocument,
          powerScope:scope,powerPublicationRevision:issuedPublication,expiresAt:data.expiresAt},{timeoutMs:2500}).catch(()=>false);
        if(closed===true&&session===owner){retireOpening();retireSummonProbe();retireSession();}
      }else if(data.source==='shortcut'||!data.source)await close(true);
      return;
    }
    const admission={...period,admissionRevision:getSharedPowerLifecycle()?.admissionRevision??0};
    const sharedAdmits=(committed=false)=>{const shared=getSharedPowerLifecycle();return !!shared&&(committed?sameSequence(shared):sameSummon(shared))&&admissionCurrent(admission,shared);};
    let confirmed:PowerLifecycleState|undefined;
    if(opening||summonProbe){
      if((opening&&!newerPeriod(period,opening))||(summonProbe&&!newerPeriod(period,summonProbe)))return;
      // A Native summon can arrive before its Ready event. Only a matching
      // readback accepted by the shared source can displace the old opening.
      retireSummonProbe();const probe=summonProbe={...admission,controller:new AbortController()};
      const accept=beginSharedPowerLifecycleReadback();
      try{
        confirmed=await readPower(probe.controller.signal,signal=>powerLifecycle.get(undefined,signal));
        if(ended||summonProbe!==probe||data.expiresAt!<=Date.now()||!periodAdmitted(period,confirmed)||!sameSummon(confirmed))return;
        accept(confirmed);
        if(summonProbe!==probe||opening||!readbackAdmitted(admission,confirmed))return;
      }catch{return;}
      finally{if(summonProbe===probe)summonProbe=null;}
    }
    const work=opening={...admission,controller:new AbortController()};const ticket=++epoch;
    const accept=beginSharedPowerLifecycleReadback();
    try{const [settings,power]=await Promise.all([loadRadialSettings(),confirmed??readPower(work.controller.signal,signal=>powerLifecycle.get(undefined,signal))]);
      if(ended||ticket!==epoch||!settings.enabled||!periodAdmitted(period,power)||!sameSummon(power)||data.expiresAt!<=Date.now())return;
      if(!confirmed)accept(power);
      if(ticket!==epoch||!readbackAdmitted(admission,power))return;
      if(session)await closeSession();
      if(ended||ticket!==epoch||!sharedAdmits()||data.expiresAt!<=Date.now())return;
      const snapshot=getSharedPowerLifecycle(),scope=sharedPowerWriteScope(snapshot);
      const publication=snapshot?.publicationRevision;
      if(!scope||!sameSummon(snapshot)||snapshot?.scopeReadbackPending||publication===undefined||!Number.isSafeInteger(publication)||publication<=0)return;
      const nonce=crypto.randomUUID(),s:Session={wheelId:0,nonce,summonIssuedAt:data.issuedAt!,nativeDocument:data.nativeDocument,settings,generation:getSettingsGeneration(),...admission,tdp:emptyTdp(),performance:emptyRadialPerformance(),fan:emptyRadialFan(),powerRead:new AbortController(),input:emptyRadialInput(),utilities:emptyRadialUtilities(),levels:{},levelSources:{},pending:false,seen:new Set()};
      const source=data.source==='monitor'?'monitor':data.source==='fullscreen'?'fullscreen':data.source==='fullscreen-raw'?'fullscreen-raw':'shortcut';
      const receipt=await invoke<{id:number;nonce:string}>('radial.create',{nonce,source,...period,nativeDocument:data.nativeDocument,powerScope:scope,powerPublicationRevision:publication,x:Number.isFinite(data.x)?Math.round(data.x!):0,y:Number.isFinite(data.y)?Math.round(data.y!):0,frame:frame(s)},{timeoutMs:7000});
      if(!Number.isSafeInteger(receipt.id)||receipt.id<1||receipt.nonce!==nonce)throw new Error('轮盘窗口回执无效');s.wheelId=receipt.id;
      if(ended||ticket!==epoch||!sharedAdmits(true)){await invoke('radial.close',identity(s));return;}session=s;startHeartbeat(s);void loadLevels(s);void loadTdp(s);void refreshFan(s);void refreshInput(s);utilityActions.resetSession();void refreshUtility(s,'monitor.templates');void refreshUtility(s,'steam.controls',true);
    }catch(e){if(!work.controller.signal.aborted)console.warn('[radial] summon',e);}
    finally{if(opening===work)opening=null;work.controller.abort();}
  }
  async function readActionPower(s:Session,signal:AbortSignal,load:(signal:AbortSignal)=>Promise<PowerLifecycleState>){
    const accept=beginSharedPowerLifecycleReadback();
    const power=await readPower(signal,load);
    // Native can observe the next boundary before the window delivers its event.
    accept(power);checkPowerRead(signal);
    if(!readbackAdmitted(s,power))throw powerChanged();
    return power;
  }
  async function checkpoint(s:Session,signal:AbortSignal){if(ended||session!==s||s.generation!==getSettingsGeneration())throw new Error('会话或设置已变化，请重新呼出。');
    const power=await readActionPower(s,signal,signal=>powerLifecycle.get(undefined,signal));
    if(session!==s)throw new Error('菜单已经关闭。');
    const current=await readPower(signal,loadRadialSettings);
    if(ended||session!==s||s.generation!==getSettingsGeneration()||current.revision!==s.settings.revision||!current.enabled)throw new Error('菜单设置已变化，请重新呼出。');
    return power;
  }
  async function execute(data:Identity&{intent:unknown}){
    if(!matches(data))return;const s=session!,v=data.intent as Record<string,unknown>;
    if(!v||typeof v!=='object'||typeof v.requestId!=='string'||v.requestId.length>100||s.seen.has(v.requestId)||s.pending)return;
    const id=v.requestId;s.seen.add(id);if(s.seen.size>64){await close();return;}
    const result=(ok:boolean,message:string,extra:Record<string,unknown>={})=>invoke('radial.result',{...identity(s),result:{requestId:id,ok,message,...extra}},{timeoutMs:2500});
    let refreshRetiredAction:(()=>void)|undefined;
    s.pending=true;
    try{
      if(!Number.isSafeInteger(v.issuedAt)||!Number.isSafeInteger(v.expiresAt)||Number(v.issuedAt)>Date.now()+500||Number(v.expiresAt)<=Date.now()||Number(v.expiresAt)<=Number(v.issuedAt)||Number(v.expiresAt)-Number(v.issuedAt)>5000||v.revision!==s.settings.revision||typeof v.itemId!=='string')throw new Error('菜单操作已过期。');
      const item=findRadialItem(s.settings,v.itemId);const parent=s.settings.pages.flatMap(p=>p.items).find(p=>p.children?.some(c=>c.id===v.itemId));
      if(!item||!item.enabled||item.action==='none'||item.action==='submenu'||(parent&&(!parent.enabled||parent.action!=='submenu')))throw new Error('动作已停用。');
      const targetRoute=pageRoutes[item.action];
      const initialRoute=targetRoute?router.currentRoute.value:null;
      const routeFeedback=targetRoute&&initialRoute?.path!==targetRoute?captureKeyFeedbackPower():null;
      const signal=s.powerRead.signal,sequence=observedNotificationSequence,expiresAt=Number(v.expiresAt);
      const scopeAdmitted=()=>{const shared=getSharedPowerLifecycle();return !ended&&s.generation===getSettingsGeneration()&&Date.now()<expiresAt&&!!shared&&admissionCurrent(s,shared)&&shared.observedNotificationSequence===sequence;};
      const actionAdmitted=()=>session===s&&!signal.aborted&&scopeAdmitted();
      const checkAdmission=()=>{if(!actionAdmitted())throw powerChanged();};
      const actionPower=(load:(signal:AbortSignal)=>Promise<PowerLifecycleState>)=>readActionPower(s,signal,load);
      const checkedPower=await checkpoint(s,signal);checkAdmission();
      if(isUtilityGroup(item.action)){
        if(typeof v.utilityChoice!=='string'||typeof v.utilityRevision!=='string')throw Error('菜单选项请求无效');
        const group=item.action,observe=<T>(load:(signal?:AbortSignal)=>Promise<T>)=>readPower(signal,load);
        const steam=group==='steam.controls';
        const powerScope=sharedPowerWriteScope(getSharedPowerLifecycle());
        const powerPublicationRevision=checkedPower.publicationRevision;
        if(!powerScope||(!steam&&powerPublicationRevision===undefined))throw powerChanged();
        const monitorPower=!steam&&powerPublicationRevision!==undefined?{powerScope,powerPublicationRevision,check:checkAdmission}:undefined;
        const onSteamDispatched=steam?()=>{
          if(actionAdmitted())void result(true,'',{feedbackOnly:true,proof:'steam-shell-dispatch',feedbackProof:'steam-command-dispatched',utilityChoice:v.utilityChoice}).catch(()=>undefined);
        }:undefined;
        refreshRetiredAction=()=>{if(signal.aborted)void refreshUtility(s,group);};
        try{const outcome=await utilityActions.apply(group,{choice:v.utilityChoice,sourceRevision:v.utilityRevision},{generation:s.powerGeneration,checkpoint:()=>utilityCheckpoint(s,expiresAt),readPower:actionPower,checkAdmission,observe,onSteamDispatched,steamPowerScope:steam?powerScope:undefined,monitorPower});
          checkAdmission();
          if(session!==s)return;s.utilities[group]=outcome.frame;
          const monitorFeedback=group==='monitor.templates'&&outcome.feedbackProof==='monitor-template-saved'&&actionAdmitted()
            ?{feedbackProof:outcome.feedbackProof,itemId:item.id,utilityChoice:v.utilityChoice,utilityRevision:v.utilityRevision}:{};
          await result(true,outcome.notice,{utilities:s.utilities,saved:outcome.saved,applied:outcome.applied,pending:outcome.pending,proof:outcome.proof,...monitorFeedback});return;
        }catch(error){checkAdmission();if(session===s&&!signal.aborted){const next=await utilityActions.read(group,checkAdmission,false,observe).catch(()=>({...emptyRadialUtilities()[group],notice:(error as Error).message}));
          checkAdmission();if(session===s&&!signal.aborted)s.utilities[group]=next;}throw error;}
      }
      if(item.action==='input.pad'||item.action==='input.gyro'){
        if(!isRadialInputField(v.inputField)||typeof v.inputValue!=='string'||typeof v.inputRevision!=='string')throw Error('输入选项请求无效');
        refreshRetiredAction=()=>{if(signal.aborted)void refreshInput(s);};
        try{const outcome=await inputActions.apply(item.action,{field:v.inputField,value:v.inputValue,sourceRevision:v.inputRevision},{generation:s.powerGeneration,checkpoint:checkAdmission,readPower:actionPower,readSettings:load=>readPower(signal,load),settlementCheckpoint:()=>inputCheckpoint(s)});
          if(session!==s)return;s.input=outcome.frame;await result(true,outcome.notice,{input:s.input,saved:outcome.saved,applied:outcome.applied,pending:outcome.pending===true,
            ...(outcome.feedbackProof&&actionAdmitted()?{proof:'settings-commit',feedbackProof:outcome.feedbackProof}:{})});return;
        }catch(error){if(session===s&&!signal.aborted)s.input=await inputActions.read(()=>inputCheckpoint(s)).catch(()=>({...emptyRadialInput(),notice:(error as Error).message}));throw error;}
      }
      if(item.action==='fan'){
        if(!isRadialFanChoice(v.fanChoice)||typeof v.fanRevision!=='string')throw Error('风扇档位请求无效');
        const choice=v.fanChoice,seen=s.seen.size;
        let releaseCurrent:(()=>boolean)|undefined,offProgress=false;
        const confirmOff=()=>{
          if(!offProgress||!releaseCurrent)return;
          const current=releaseCurrent;releaseCurrent=undefined;
          if(s.seen.size===seen&&actionAdmitted()&&current())
            void result(true,'',{feedbackOnly:true,proof:'fan-release-ack',feedbackProof:'fan-off-released'}).catch(()=>undefined);
        };
        const onFanOffRelease=choice==='off'?(current:()=>boolean)=>{releaseCurrent=current;confirmOff();}:undefined;
        try{const outcome=await fanActions.apply({choice,sourceRevision:v.fanRevision},{generation:s.powerGeneration,
          checkpoint:()=>{checkPowerRead(signal);fanCheckpoint(s,expiresAt);},readPower:actionPower,onFanOffRelease});
          if(session!==s)return;s.fan=outcome.frame;
          const awaitRelease=choice==='off'&&outcome.pending===true&&actionAdmitted();
          const accepted=await result(outcome.applied||outcome.saved||outcome.pending===true,outcome.frame.pending?outcome.notice:outcome.frame.notice,{fan:s.fan,saved:outcome.saved,applied:outcome.applied,pending:outcome.pending===true,
            ...(outcome.feedbackProof&&actionAdmitted()?{proof:'settings-commit',feedbackProof:outcome.feedbackProof}:awaitRelease?{proof:'fan-off-awaiting-release'}:{})});
          offProgress=awaitRelease&&accepted===true;confirmOff();return;
        }catch(error){if(session===s)s.fan=await fanActions.read(()=>fanCheckpoint(s)).catch(()=>({...emptyRadialFan(),notice:(error as Error).message}));throw error;}
      }
      if(item.action==='performance'){
        if(!s.snapshot||typeof v.control!=='string'||typeof v.controlRevision!=='string'||!['string','number','boolean'].includes(typeof v.value))throw Error('性能控件请求无效');
        const intent:RadialPerformanceIntent={key:v.control,value:v.value as RadialPerformanceIntent['value'],sourceRevision:v.controlRevision};
        const outcome=await applyRadialPerformance(s.snapshot,s.performance,intent,{
          read:()=>readPower(signal,()=>getContinuousPerformanceSnapshot('effective')),capability:()=>readPower(signal,()=>getTdpExecutionCapability(true)),checkpoint:async()=>{await checkpoint(s,signal);},
          admit:actionAdmitted,
          update:updateContinuousPerformanceControls,nextRevision:()=>crypto.randomUUID(),
        });
        if(session!==s)return;s.snapshot=outcome.snapshot;s.performance=outcome.frame;
        const tdp=outcome.frame.controls.find(control=>control.key==='tdp');if(tdp?.kind==='slider')s.tdp={...s.tdp,min:tdp.min,max:tdp.max,value:tdp.value};
        await result(outcome.ok,outcome.message,{performance:s.performance,tdp:s.tdp,saved:outcome.saved,applied:outcome.applied,proof:outcome.proof,
          ...(outcome.feedbackProof&&actionAdmitted()?{feedbackProof:outcome.feedbackProof}:{})});return;
      }
      if(isRadialLevelAction(item.action)){
        const action=item.action,expected=s.levels[action],source=s.levelSources[action];
        if(!isRadialPercent(v.value)||!isRadialPercent(expected)||!source)throw new Error('当前控件不可调节。');
        const powerScope=sharedPowerWriteScope(getSharedPowerLifecycle()),powerPublicationRevision=checkedPower.publicationRevision;
        if(!powerScope||powerPublicationRevision===undefined)throw powerChanged();
        checkAdmission();
        const receipt=await invoke<LevelReceipt>('radial.level',{...identity(s),action,value:v.value,expected,source,expiresAt,powerScope,powerPublicationRevision},{signal,timeoutMs:2500});
        checkAdmission();
        const observed=levelObservation(receipt);rememberLevel(s,action,observed);
        const label=RADIAL_LEVELS[action].label;
        const message=receipt.ok&&observed?
          (action==='display.brightness'?'亮度方案已设为 ':label+'已设为 ')+observed.value+'%'+(receipt.muted?' · 仍静音':''):
          receipt.saved?'亮度已写入电源方案，但未确认应用。':observed?label+'状态已变化或写入未确认，请核对后重试。':label+'当前不可调节。';
        await result(receipt.ok===true&&observed!==null,message,{levels:s.levels});return;
      }
      if(item.action==='tdp'){
        if(!s.snapshot||!s.tdp.available||typeof v.value!=='number'||!Number.isInteger(v.value)||v.value<s.tdp.min||v.value>s.tdp.max)throw new Error('当前 TDP 值超出设备或策略限值。');
        const capability=await readPower(signal,()=>getTdpExecutionCapability(true));if(!capability.ready||v.value<capability.minPL1||v.value>capability.maxPL1)throw new Error('TDP 通道或限值已变化。');
        const before=s.snapshot;
        await checkpoint(s,signal);const receipt=await updateContinuousPerformanceControls(before.identity,{tdp:v.value},actionAdmitted);
        if(session!==s)return;s.snapshot=receipt;s.tdp.value=receipt.bank?.tdp??s.tdp.value;
        s.performance=radialPerformanceFrame(receipt,capability,crypto.randomUUID());
        const retained=sameRadialPerformanceOwner(before,receipt)&&receipt.bank?.tdp===v.value;
        const saved=retained&&before.identity.revision!==receipt.identity.revision;
        const confirmed=radialTdpWriteConfirmed(before,receipt,v.value);
        await result(confirmed,confirmed?`TDP 已确认写入 ${v.value} W`:retained&&receipt.tdpWriteReceipt?.noWriteReason?receipt.tdpWriteReceipt.noWriteReason:saved?'目标已保存；本次硬件写入尚未确认。':retained?'TDP 目标未改变。':'TDP 设置回读不匹配。',
          {tdp:s.tdp,performance:s.performance,saved,applied:confirmed,proof:confirmed?'write-ack':'unconfirmed',
           ...(confirmed&&actionAdmitted()?{feedbackProof:'tdp-write-ack'}:{})});return;
      }
      if(item.action==='ymcc.show'||targetRoute){
        const powerScope=sharedPowerWriteScope(getSharedPowerLifecycle());
        const powerPublicationRevision=checkedPower.publicationRevision;
        if(!powerScope||powerPublicationRevision===undefined)throw powerChanged();
        const presentationPower={powerScope,powerPublicationRevision};
        if(await result(true,'正在打开 YMCC')!==true||!actionAdmitted())return;
        const closing=close(),handoff=epoch;
        const handoffCurrent=()=>handoff===epoch&&scopeAdmitted()&&getSharedPowerLifecycle()?.publicationRevision===powerPublicationRevision;
        await closing;if(!handoffCurrent())return;
        if(!targetRoute){if(!await windowApi.show(presentationPower))throw new Error('YMCC 窗口未确认显示');return;}
        const shown=await windowApi.showForPageHandoff(presentationPower);
        if(shown!==true&&(!shown||shown.accepted!==true))throw new Error('YMCC 窗口未确认显示');
        if(!handoffCurrent()||router.currentRoute.value!==initialRoute)return;
        const navigation=await router.push(targetRoute);
        if(navigation===undefined&&router.currentRoute.value.path===targetRoute&&handoffCurrent()&&
            routeFeedback&&!routeFeedback[3]&&shown!==true&&shown.stableOrdinaryEpoch===routeFeedback[5]){
          sendKeyFeedback('ChangeTabs',null,routeFeedback);
        }
        return;
      }
      let ok=false;
      if(item.action==='windows.thisPc'||item.action==='windows.browser'){
        ok=await invoke<boolean>('radial.openWindowsTarget',{target:item.action,
          powerScope:[s.powerGeneration,s.powerSuspendSerial,sequence],powerPublicationRevision:checkedPower.publicationRevision},
          {timeoutMs:6000,signal});
      }
      else if(item.action==='windows.taskView')ok=await shell.taskView([s.powerGeneration,s.powerSuspendSerial,sequence],signal);
      if(ok!==true)throw new Error('Windows 未确认接受操作。');
      // Shell may finish after B, reconfiguration or a power notification.
      if(!actionAdmitted())throw powerChanged();
      if(await result(true,'已发送到 Windows',{feedbackProof:'windows-accepted'})===true&&actionAdmitted())await close();
    }catch(e){if(session===s)await result(false,(e as Error).message,{fan:s.fan,input:s.input,utilities:s.utilities,levels:s.levels}).catch(()=>undefined);}
    finally{s.pending=false;if(session===s)refreshRetiredAction?.();}
  }
  const refreshFanDisplay=()=>{const s=session;if(s&&!s.pending)void refreshFan(s);};
  const offUtility=utilityActions.observe(group=>{const s=session;if(s&&!s.pending)void refreshUtility(s,group);});
  const offInput=inputActions.observe(()=>{const s=session;if(s&&!s.pending)void refreshInput(s);});
  const offFanDisplay=onFanMirrorDisplay(refreshFanDisplay),offFanGate=onFanMirrorUiGate(refreshFanDisplay);
  const offSummon=on<SummonRequest>('radial.summon-request',data=>{void summon(data);});
  const offIntent=on<Identity&{intent:unknown}>('radial.intent',data=>{void execute(data);});
  const offClosed=on<Identity>('radial.closed',data=>{if(matches(data))retireSession();});
  const offPower=[onSharedPowerLifecycle(snapshot=>{
    if(ended)return;
    if(isNativeRuntime)touchDemand.reconcile();
    const notificationChanged=observedNotificationSequence!==snapshot.observedNotificationSequence;
    observedNotificationSequence=snapshot.observedNotificationSequence;
    if(summonProbe&&summonProbe.admissionRevision!==(snapshot.admissionRevision??0))retireSummonProbe();
    if(opening&&!admissionCurrent(opening,snapshot))retireOpening();
    if(session&&!admissionCurrent(session,snapshot))void closeSession();
    else if(session&&notificationChanged){const old=session.powerRead;session.powerRead=new AbortController();old.abort();}
  },{observeSuspendSerial:true,observeNotificationSequence:true,onReadyRecheck:()=>{if(isNativeRuntime)touchDemand.reconcile();}}),onPowerSourceNotification('immediate',()=>{void close();})];
  const offPad=on<{connected?:boolean}>('gamepad.state',data=>{if(data.connected===false&&session)void close();});
  const settingsChanged=()=>{void close();if(isNativeRuntime)void touchDemand.refresh();};window.addEventListener('ymcc:radial-settings-changed',settingsChanged);
  if(isNativeRuntime)void touchDemand.refresh();
  return {stop(){if(ended)return;ended=true;touchDemand.stop();utilityActions.stop();offUtility();inputActions.stop();offInput();fanActions.stop();offFanDisplay();offFanGate();offSummon();offIntent();offClosed();offPower.forEach(off=>off());offPad();stopHeartbeat();window.removeEventListener('ymcc:radial-settings-changed',settingsChanged);void close();}};
}
