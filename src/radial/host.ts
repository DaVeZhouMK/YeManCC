import type { Router } from 'vue-router';
import { isRadialTestingEnabled } from './testingState';
import { invoke, isNativeRuntime, on } from '@/bridge/ipc';
import { powerLifecycle, shell, windowApi, type PowerLifecycleState } from '@/bridge/api';
import { captureKeyFeedbackPower, sendKeyFeedback } from '@/bridge/keyFeedback';
import { beginSharedPowerLifecycleReadback, captureSharedPowerPublicationPermit, confirmSharedPowerPublication, getSharedPowerLifecycle, onSharedPowerLifecycle, isSharedPowerLifecycleAdmitted, requestSharedPowerLifecycleReconcile, sharedPowerWriteScope, type SharedPowerLifecycleSnapshot, type SharedPowerWriteScope } from '@/bridge/powerLifecycleState';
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
import { emptyRadialUtilities, isUtilityGroup, type RadialUtilities, type RadialUtilityGroup, type RadialUtilityState } from './utilities';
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
interface FramePreparation {publication:number;state:'pending'|'accepted'|'rejected';controller:AbortController}
interface Session extends Identity, PowerAdmission {summonIssuedAt:number;nativeDocument:string;settings:RadialSettings;generation:number;tdp:TdpDraft;performance:RadialPerformanceFrame;fan:RadialFanFrame;powerRead:AbortController;input:RadialInputFrame;utilities:RadialUtilities;levels:RadialLevelValues;levelSources:Partial<Record<RadialLevelAction,string>>;snapshot?:ContinuousPerformanceSnapshot;tdpPreparation?:FramePreparation;levelPreparation?:FramePreparation;pending:boolean;seen:Set<string>}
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
  let pendingPad: { scope: SharedPowerWriteScope; publication: number; connected: boolean } | null = null;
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
        if(s.tdpPreparation?.state!=='accepted')void loadTdp(s);
        if(s.levelPreparation?.state!=='accepted')void loadLevels(s);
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
  let passiveFramePublication = Promise.resolve();
  function enqueuePassiveFrame(publish: () => Promise<void>) {
    const delivery = passiveFramePublication.then(publish);
    passiveFramePublication = delivery.catch(() => undefined);
    return delivery;
  }
  async function refreshPassiveFrame<T extends { sourceRevision: string; notice: string }>(
    s: Session,
    observed: () => T,
    read: (check: () => void, signal: AbortSignal) => Promise<T>,
    unavailable: () => T,
    patch: (next: T) => Partial<Pick<Session, 'fan' | 'input' | 'utilities'>>,
  ) {
    const shared = getSharedPowerLifecycle(), permit = captureSharedPowerPublicationPermit();
    if (ended || session !== s || s.pending || !shared || !admissionCurrent(s, shared) || !permit) return;
    const signal = s.powerRead.signal, previous = observed();
    const current = (settling = false) => !ended && session === s && (settling || !s.pending) && !signal.aborted &&
      s.generation === getSettingsGeneration() && observed() === previous && permit.current();
    const check = () => { if (!current()) throw powerChanged(); };
    let next: T;
    try {
      next = await read(check, signal);
      if (next.sourceRevision === previous.sourceRevision) return;
    } catch (error) {
      if (!current()) return;
      next = unavailable();
      next.notice = (error as Error).message;
    }
    // Each request replaces the whole wheel frame. Build from the latest
    // acknowledged state when this lane reaches the front of the queue.
    const publish = async () => {
      if (!current()) return;
      const accepted = await readPower(signal, signal => invoke<boolean | 'renderer-not-ready'>('radial.frame', {
        ...identity(s), ...permit.wire, frame: { ...frame(s), ...patch(next) },
      }, { signal, timeoutMs: 2500 }));
      if (accepted === true && current(true)) Object.assign(s, patch(next));
    };
    await enqueuePassiveFrame(publish).catch(() => undefined);
  }
  function refreshUtility(s: Session, group: RadialUtilityGroup, force = false) {
    return refreshPassiveFrame<RadialUtilityState>(s, () => s.utilities[group],
      (check, signal) => utilityActions.read(group, check, force, load => readPower(signal, load)),
      () => emptyRadialUtilities()[group], next => ({ utilities: { ...s.utilities, [group]: next } }));
  }
  function refreshInput(s: Session) {
    return refreshPassiveFrame(s, () => s.input,
      (check, signal) => inputActions.read(check, load => readPower(signal, load)),
      emptyRadialInput, next => ({ input: next }));
  }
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
  function refreshFan(s: Session) {
    return refreshPassiveFrame(s, () => s.fan,
      (check, signal) => readPower(signal, () => fanActions.read(check)),
      emptyRadialFan, next => ({ fan: next }));
  }
  const frame=(s:Session)=>({
    theme:typeof document==='undefined'?undefined:document.documentElement.dataset.theme,
    settings:s.settings,tdp:s.tdp,performance:s.performance,fan:s.fan,input:s.input,utilities:s.utilities,levels:s.levels,feedback:s.settings.feedback});
  const matches=(data:Identity)=>!!session&&session.wheelId===data.wheelId&&session.nonce===data.nonce;
  const identity=(s:Identity)=>({wheelId:s.wheelId,nonce:s.nonce});
  function retireSession(){const s=session;session=null;pendingPad=null;stopHeartbeat();s?.powerRead.abort();return s;}
  async function closeSession(userInitiated=false){const s=retireSession();if(s)await invoke('radial.close',{...identity(s),userInitiated},{timeoutMs:2500}).catch(()=>undefined);}
  function retireOpening(){++epoch;const old=opening;opening=null;old?.controller.abort();}
  function retireSummonProbe(){const old=summonProbe;summonProbe=null;old?.controller.abort();}
  async function close(userInitiated=false){retireOpening();retireSummonProbe();await closeSession(userInitiated);}
  const touchDemand=createRadialTouchDemand({current:getSharedPowerLifecycle,
    load:()=>loadRadialSettings({afterPendingRead:true}),
    send:args=>invoke('radial.configure',args,{timeoutMs:2500}),
    reconcilePower:()=>requestSharedPowerLifecycleReconcile('radial-touch-configure-refused'),
    fault:error=>console.warn('[radial]',error)});
  const rememberLevel=(s:Session,action:RadialLevelAction,observed:LevelObservation|null)=>{
    s.levels[action]=observed?.value??null;
    s.levelSources[action]=observed?.source;
  };
  function beginPreparation(s: Session, slot: 'levelPreparation' | 'tdpPreparation') {
    const shared=getSharedPowerLifecycle(),permit=captureSharedPowerPublicationPermit();
    if(ended||session!==s||s.pending||!shared||!admissionCurrent(s,shared)||!permit)return;
    const publication=permit.wire.powerPublicationRevision;
    const previous = s[slot];
    if (previous && (previous.state === 'accepted' || previous.publication >= publication)) return;
    const parent = s.powerRead.signal;
    if (parent.aborted) return;
    const controller = new AbortController();
    const work: FramePreparation = { publication, state: 'pending', controller };
    const retire = () => controller.abort();
    parent.addEventListener('abort', retire, { once: true });
    // Publish the new owner first: abort can synchronously deliver another Ready.
    s[slot] = work;
    previous?.controller.abort();
    const current = (settling = false) => !ended && session === s && s[slot] === work &&
      (settling || !s.pending) && !controller.signal.aborted && s.generation === getSettingsGeneration() && permit.current();
    const finish = () => {
      parent.removeEventListener('abort', retire);
      if (s[slot] !== work || work.state !== 'pending') return;
      if (s.pending && permit.current()) s[slot] = undefined;
      else work.state = 'rejected';
    };
    return { work, permit, signal: controller.signal, current, finish };
  }
  async function loadLevels(s:Session){
    if (ended || session !== s || s.pending || s.levelPreparation?.state === 'accepted') return;
    const actions=new Set<RadialLevelAction>();
    for(const page of s.settings.pages)for(const item of page.items){
      if(!item.enabled)continue;
      if(isRadialLevelAction(item.action))actions.add(item.action);
      if(item.action==='submenu')for(const child of item.children??[])if(child.enabled&&isRadialLevelAction(child.action))actions.add(child.action);
    }
    if(!actions.size)return;
    const preparation = beginPreparation(s, 'levelPreparation');
    if (!preparation) return;
    const { work, permit, signal, current, finish } = preparation;
    try{
      if (!current()) return;
      const values = await readPower(signal, signal => Promise.all([...actions].map(async action => {
        const receipt = await invoke<LevelReceipt>('radial.level', { ...identity(s), action, ...permit.wire }, { signal, timeoutMs: 2500 }).catch(() => null);
        return [action, receipt && levelObservation(receipt)] as const;
      })));
      await enqueuePassiveFrame(async () => {
        if (!current()) return;
        const levels = { ...s.levels };
        for (const [action, value] of values) levels[action] = value?.value ?? null;
        const delivered = await readPower(signal, signal => invoke<boolean | 'renderer-not-ready'>('radial.frame', {
          ...identity(s), ...permit.wire, frame: { ...frame(s), levels },
        }, { signal, timeoutMs: 2500 }));
        if (!current(true)) return;
        if (delivered === 'renderer-not-ready') s.levelPreparation = undefined;
        if (delivered !== true) return;
        for (const [action, value] of values) rememberLevel(s, action, value);
        work.state = 'accepted';
      });
    }catch{/* This passive read does not close the wheel or replay an action. */}
    finally { finish(); }
  }
  async function loadTdp(s:Session){
    const preparation = beginPreparation(s, 'tdpPreparation');
    if (!preparation) return;
    const { work, permit, signal, current, finish } = preparation;
    const check=()=>{if(!current())throw powerChanged();};
    const read=<T>(load:(signal:AbortSignal)=>Promise<T>)=>{check();return readPower(signal,load);};
    let snapshot:ContinuousPerformanceSnapshot|undefined,tdp:TdpDraft,performance:RadialPerformanceFrame;
    try{
      try{
        const capability=await read(signal=>getTdpExecutionCapability(true,signal));check();
        snapshot=await read(()=>getContinuousPerformanceSnapshot('effective',undefined,undefined,'read-only',undefined,
          {signal,check,read,profilePreparation:{signal,check,current}}));check();
        const min=Math.max(snapshot.hardwareMinimum,capability.minPL1),max=Math.min(snapshot.hardwareMaximum,capability.maxPL1,snapshot.bank?.tdpCeiling??0);
        performance=radialPerformanceFrame(snapshot,capability,crypto.randomUUID());
        tdp={available:capability.ready&&!!snapshot.side&&!!snapshot.bank&&min<=max,min,max,value:snapshot.bank?.tdp??min,label:(snapshot.identity.scope==='dedicated'?(snapshot.gameName||'游戏专属'):'全局')+' · '+(snapshot.side==='ac'?'接电':'电池'),reason:capability.ready?'当前电源或游戏策略不可调节':capability.error||'TDP 写入通道未就绪'};
      }catch(e){
        if(!current())return;
        snapshot=undefined;tdp={...emptyTdp(),label:'TDP 不可用',reason:(e as Error).message};performance={...emptyRadialPerformance(),feedback:(e as Error).message};
      }
      const live = await readActionPower(s, signal, signal => powerLifecycle.get(undefined, signal));
      if (live.publicationRevision !== work.publication) return;
      let refused = false;
      await enqueuePassiveFrame(async () => {
        if (!current()) return;
        const delivered = await readPower(signal, signal => invoke<boolean | 'renderer-not-ready'>('radial.frame', {
          ...identity(s), ...permit.wire, frame: { ...frame(s), tdp, performance },
        }, { signal, timeoutMs: 2500 }));
        if (!current(true)) return;
        if (delivered === 'renderer-not-ready') s.tdpPreparation = undefined;
        else if (delivered === true) {
          Object.assign(s, { snapshot, tdp, performance });
          work.state = 'accepted';
        } else refused = true;
      });
      if (refused && current()) await readActionPower(s, signal, signal => powerLifecycle.get(undefined, signal));
    }catch{/* A retired baseline cannot close the wheel or publish a failure frame. */}
    finally { finish(); }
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
    const current=await readPower(signal,()=>loadRadialSettings());
    if(ended||session!==s||s.generation!==getSettingsGeneration()||current.revision!==s.settings.revision||!current.enabled)throw new Error('菜单设置已变化，请重新呼出。');
    return power;
  }
  async function execute(data:Identity&{intent:unknown}){
    if(!matches(data))return;const s=session!,v=data.intent as Record<string,unknown>;
    if(!v||typeof v!=='object'||typeof v.requestId!=='string'||v.requestId.length>100||s.seen.has(v.requestId)||s.pending)return;
    const id=v.requestId;s.seen.add(id);if(s.seen.size>64){await close();return;}
    const result=(ok:boolean,message:string,extra:Record<string,unknown>={},power?:{powerScope:SharedPowerWriteScope;powerPublicationRevision:number})=>
      invoke('radial.result',{...identity(s),...power,result:{requestId:id,ok,message,...extra}},{timeoutMs:2500});
    let refreshAfterFailure: (() => Promise<void>) | undefined;
    let failed = false;
    let levelWriteUnconfirmed = false;
    s.pending=true;
    try{
      if(!Number.isSafeInteger(v.issuedAt)||!Number.isSafeInteger(v.expiresAt)||Number(v.issuedAt)>Date.now()+500||Number(v.expiresAt)<=Date.now()||Number(v.expiresAt)<=Number(v.issuedAt)||Number(v.expiresAt)-Number(v.issuedAt)>5000||v.revision!==s.settings.revision||typeof v.itemId!=='string')throw new Error('菜单操作已过期。');
      const item=findRadialItem(s.settings,v.itemId);const parent=s.settings.pages.flatMap(p=>p.items).find(p=>p.children?.some(c=>c.id===v.itemId));
      if(!item||!item.enabled||item.action==='none'||item.action==='submenu'||(parent&&(!parent.enabled||parent.action!=='submenu')))throw new Error('动作已停用。');
      const action = item.action;
      if (isUtilityGroup(action)) refreshAfterFailure = () => refreshUtility(s, action);
      else if (action === 'input.pad' || action === 'input.gyro') refreshAfterFailure = () => refreshInput(s);
      else if (action === 'fan') refreshAfterFailure = () => refreshFan(s);
      const targetRoute=pageRoutes[item.action];
      const initialRoute=targetRoute?router.currentRoute.value:null;
      const routeFeedback=targetRoute&&initialRoute?.path!==targetRoute?captureKeyFeedbackPower():null;
      const signal=s.powerRead.signal,sequence=observedNotificationSequence,expiresAt=Number(v.expiresAt);
      const scopeAdmitted=()=>{const shared=getSharedPowerLifecycle();return !ended&&s.generation===getSettingsGeneration()&&Date.now()<expiresAt&&!!shared&&admissionCurrent(s,shared)&&shared.observedNotificationSequence===sequence;};
      const actionAdmitted=()=>session===s&&!signal.aborted&&scopeAdmitted();
      const checkAdmission=()=>{if(!actionAdmitted())throw powerChanged();};
      const actionPower=(load:(signal:AbortSignal)=>Promise<PowerLifecycleState>)=>readActionPower(s,signal,load);
      // The renderer can use a frame before its IPC acknowledgement reaches us.
      // Reserve the action, then let that frame settle before reading its state.
      const queuedPower = captureSharedPowerPublicationPermit();
      if (!queuedPower) throw powerChanged();
      await readPower(signal, () => passiveFramePublication);
      checkAdmission();
      if (!queuedPower.current()) throw powerChanged();
      const checkedPower = await checkpoint(s, signal);
      checkAdmission();
      if (!queuedPower.current() || !readbackAdmitted(s, checkedPower) ||
          queuedPower.wire.powerPublicationRevision !== checkedPower.publicationRevision) throw powerChanged();
      const pinActionPower=()=>{
        const permit = queuedPower;
        const current=()=>actionAdmitted()&&permit.current();
        const check=()=>{if(!current())throw powerChanged();};
        const confirm=async()=>{
          check();
          const live=await actionPower(signal=>powerLifecycle.get(undefined,signal));
          if(live.publicationRevision!==permit.wire.powerPublicationRevision)throw powerChanged();
          check();
        };
        return {permit,current,check,confirm};
      };
      const performancePower=()=>{
        const {permit,current,check,confirm}=pinActionPower();
        return {permit,current,check,confirm,
          edit:{admit:current,read:<T>(work:()=>Promise<T>)=>{check();return readPower(signal,work);},confirm,powerScope:permit.wire.powerScope},
          owner:{scope:permit.wire.powerScope,publication:permit.wire.powerPublicationRevision,key:permit.operationKey,current}};
      };
      const settlePerformance=async(power:ReturnType<typeof performancePower>,ok:boolean,message:string,detail:Record<string,unknown>,feedbackProof?:string)=>{
        refreshAfterFailure = () => {
          s.tdpPreparation = undefined;
          return loadTdp(s);
        };
        const confirmed = power.current() && await power.confirm().then(() => true, () => false);
        if (confirmed && power.current() && await result(ok, message, {
          ...detail, ...(feedbackProof ? { feedbackProof } : {}),
        }, power.permit.wire) === true) {
          if (!power.current()) failed = true;
          return;
        }
        failed = true;
        if (session === s) await result(false, '电源状态已变化，本次操作未确认。', {
          saved: detail.saved, proof: detail.proof, applied: false,
        });
      };
      if(isUtilityGroup(item.action)){
        if(typeof v.utilityChoice!=='string'||typeof v.utilityRevision!=='string')throw Error('菜单选项请求无效');
        const group=item.action,observe=<T>(load:(signal?:AbortSignal)=>Promise<T>)=>readPower(signal,load);
        const steam=group==='steam.controls';
        const {permit,current,check,confirm}=pinActionPower();
        const monitorPower=steam?undefined:{...permit.wire,check,confirm};
        const steamPower=steam?{powerScope:permit.wire.powerScope,publicationRevision:permit.wire.powerPublicationRevision,check,confirm}:undefined;
        const onSteamDispatched=steam?()=>{
          if(current())void result(true,'',{feedbackOnly:true,proof:'steam-shell-dispatch',feedbackProof:'steam-command-dispatched',utilityChoice:v.utilityChoice},permit.wire).catch(()=>undefined);
        }:undefined;
        const outcome=await utilityActions.apply(group,{choice:v.utilityChoice,sourceRevision:v.utilityRevision},{generation:s.powerGeneration,checkpoint:()=>utilityCheckpoint(s,expiresAt),readPower:actionPower,checkAdmission:check,observe,onSteamDispatched,steamPower,monitorPower});
        await confirm();
        const utilities = { ...s.utilities, [group]: outcome.frame };
        const monitorFeedback=group==='monitor.templates'&&outcome.feedbackProof==='monitor-template-saved'&&current()
          ?{feedbackProof:outcome.feedbackProof,itemId:item.id,utilityChoice:v.utilityChoice,utilityRevision:v.utilityRevision}:{};
        if(await result(true,outcome.notice,{utilities,saved:outcome.saved,applied:outcome.applied,pending:outcome.pending,proof:outcome.proof,...monitorFeedback},permit.wire)!==true)throw powerChanged();
        if (current()) s.utilities[group] = outcome.frame;
        return;
      }
      if(item.action==='input.pad'||item.action==='input.gyro'){
        if(!isRadialInputField(v.inputField)||typeof v.inputValue!=='string'||typeof v.inputRevision!=='string')throw Error('输入选项请求无效');
        const {permit,current,check,confirm}=pinActionPower();
        const outcome=await inputActions.apply(item.action,{field:v.inputField,value:v.inputValue,sourceRevision:v.inputRevision},{generation:s.powerGeneration,inputPower:{...permit,current},checkpoint:check,readPower:actionPower,readSettings:load=>readPower(signal,load)});
        await confirm();
        if(await result(true,outcome.notice,{input:outcome.frame,saved:outcome.saved,applied:outcome.applied,pending:outcome.pending===true,
          ...(outcome.feedbackProof?{proof:'settings-commit',feedbackProof:outcome.feedbackProof}:{})},permit.wire)!==true)throw powerChanged();
        if (current()) s.input = outcome.frame;
        return;
      }
      if(item.action==='fan'){
        if(!isRadialFanChoice(v.fanChoice)||typeof v.fanRevision!=='string')throw Error('风扇档位请求无效');
        const { permit, current, check, confirm } = pinActionPower();
        const choice = v.fanChoice, seen = s.seen.size;
        let releaseCurrent: (() => boolean) | undefined;
        let offProgress = false;
        const confirmOff = () => {
          if (!offProgress || !releaseCurrent) return;
          const ownsRelease = releaseCurrent;
          releaseCurrent = undefined;
          if (s.seen.size === seen && current() && ownsRelease()) {
            void result(true, '', {
              feedbackOnly: true, proof: 'fan-release-ack', feedbackProof: 'fan-off-released',
            }, permit.wire).catch(() => undefined);
          }
        };
        const onFanOffRelease = choice === 'off' ? (ownsRelease: () => boolean) => {
          releaseCurrent = ownsRelease;
          confirmOff();
        } : undefined;
        const outcome = await fanActions.apply({ choice, sourceRevision: v.fanRevision }, {
          generation: s.powerGeneration, checkpoint: check, readPower: actionPower, onFanOffRelease,
        });
        await confirm();
        const awaitRelease = choice === 'off' && outcome.pending === true;
        const accepted = await result(outcome.applied || outcome.saved || outcome.pending === true,
          outcome.frame.pending ? outcome.notice : outcome.frame.notice, {
            fan: outcome.frame, saved: outcome.saved, applied: outcome.applied, pending: outcome.pending === true,
            ...(outcome.feedbackProof ? { proof: 'settings-commit', feedbackProof: outcome.feedbackProof }
              : awaitRelease ? { proof: 'fan-off-awaiting-release' } : {}),
          }, permit.wire);
        if (accepted !== true) throw powerChanged();
        if (current()) s.fan = outcome.frame;
        offProgress = awaitRelease;
        confirmOff();
        return;
      }
      if(item.action==='performance'){
        if(!s.snapshot||typeof v.control!=='string'||typeof v.controlRevision!=='string'||!['string','number','boolean'].includes(typeof v.value))throw Error('性能控件请求无效');
        const power=performancePower();
        const intent:RadialPerformanceIntent={key:v.control,value:v.value as RadialPerformanceIntent['value'],sourceRevision:v.controlRevision};
        const outcome=await applyRadialPerformance(s.snapshot,s.performance,intent,{
          read:()=>readPower(signal,()=>getContinuousPerformanceSnapshot('effective',undefined,undefined,'read-only')),capability:()=>readPower(signal,()=>getTdpExecutionCapability(true)),checkpoint:async()=>{power.check();await checkpoint(s,signal);power.check();},
          admit:power.current,
          update:(identity,patch)=>updateContinuousPerformanceControls(identity,patch,power.current,power.edit,power.owner),nextRevision:()=>crypto.randomUUID(),
        });
        const control = outcome.frame.controls.find(control => control.key === 'tdp');
        const tdp = control?.kind === 'slider' ? { ...s.tdp, min: control.min, max: control.max, value: control.value } : s.tdp;
        await settlePerformance(power, outcome.ok, outcome.message, {
          performance: outcome.frame, tdp, saved: outcome.saved, applied: outcome.applied, proof: outcome.proof,
        }, outcome.feedbackProof);
        if (power.current()) Object.assign(s, { snapshot: outcome.snapshot, performance: outcome.frame, tdp });
        return;
      }
      if(isRadialLevelAction(item.action)){
        const action=item.action,expected=s.levels[action],source=s.levelSources[action];
        if(!isRadialPercent(v.value)||!isRadialPercent(expected)||!source)throw new Error('当前控件不可调节。');
        const {permit,current,check,confirm}=pinActionPower();
        check();
        levelWriteUnconfirmed = true;
        const receipt = await invoke<LevelReceipt>('radial.level', {
          ...identity(s), action, value: v.value, expected, source, expiresAt, ...permit.wire,
        }, { signal, timeoutMs: 2500 }).catch(error => {
          if (current()) requestSharedPowerLifecycleReconcile('radial-level-write-unconfirmed');
          throw error;
        });
        await confirm();
        const observed=levelObservation(receipt);
        const label=RADIAL_LEVELS[action].label;
        const message=receipt.ok&&observed?
          (action==='display.brightness'?'亮度方案已设为 ':label+'已设为 ')+observed.value+'%'+(receipt.muted?' · 仍静音':''):
          receipt.saved?'亮度已写入电源方案，但未确认应用。':observed?label+'状态已变化或写入未确认，请核对后重试。':label+'当前不可调节。';
        const accepted = await result(receipt.ok === true && observed !== null, message, {
          levels: { ...s.levels, [action]: observed?.value ?? null },
        }, permit.wire).catch(() => false);
        if (accepted !== true) {
          // Native can retire the publication between readback and delivery.
          await confirm().catch(() => undefined);
          throw powerChanged();
        }
        if (current()) {
          rememberLevel(s, action, observed);
          levelWriteUnconfirmed = false;
        }
        return;
      }
      if(item.action==='tdp'){
        if(!s.snapshot||!s.tdp.available||typeof v.value!=='number'||!Number.isInteger(v.value)||v.value<s.tdp.min||v.value>s.tdp.max)throw new Error('当前 TDP 值超出设备或策略限值。');
        const power=performancePower();
        const capability=await readPower(signal,()=>getTdpExecutionCapability(true));if(!capability.ready||v.value<capability.minPL1||v.value>capability.maxPL1)throw new Error('TDP 通道或限值已变化。');
        const before=s.snapshot;
        power.check();await checkpoint(s,signal);power.check();
        const receipt=await updateContinuousPerformanceControls(before.identity,{tdp:v.value},power.current,power.edit,power.owner);
        const tdp = { ...s.tdp, value: receipt.bank?.tdp ?? s.tdp.value };
        const performance = radialPerformanceFrame(receipt, capability, crypto.randomUUID());
        const retained=sameRadialPerformanceOwner(before,receipt)&&receipt.bank?.tdp===v.value;
        const saved=retained&&before.identity.revision!==receipt.identity.revision;
        const confirmed=radialTdpWriteConfirmed(before,receipt,v.value);
        await settlePerformance(power,confirmed,confirmed?`TDP 已确认写入 ${v.value} W`:retained&&receipt.tdpWriteReceipt?.noWriteReason?receipt.tdpWriteReceipt.noWriteReason:saved?'目标已保存；本次硬件写入尚未确认。':retained?'TDP 目标未改变。':'TDP 设置回读不匹配。',
          { tdp, performance, saved, applied: confirmed, proof: confirmed ? 'write-ack' : 'unconfirmed' }, confirmed ? 'tdp-write-ack' : undefined);
        if (power.current()) Object.assign(s, { snapshot: receipt, tdp, performance });
        return;
      }
      if (item.action === 'ymcc.show' || targetRoute) {
        const presentationPower = queuedPower.wire;
        if (await result(true, '正在打开 YMCC', {}, presentationPower) !== true) throw powerChanged();
        if (!actionAdmitted() || !queuedPower.current()) return;
        const closing = close(), handoff = epoch;
        const handoffCurrent = () => handoff === epoch && scopeAdmitted() && queuedPower.current();
        const confirmHandoff = () => confirmSharedPowerPublication({
          wire: presentationPower, current: handoffCurrent,
        }).catch(() => false);
        await closing;
        if (!handoffCurrent()) return;
        if (!targetRoute) {
          if (!await windowApi.show(presentationPower)) requestSharedPowerLifecycleReconcile('radial-window-show-refused');
          return;
        }
        const shown = await windowApi.showForPageHandoff(presentationPower);
        if (shown !== true && (!shown || shown.accepted !== true)) {
          requestSharedPowerLifecycleReconcile('radial-page-window-show-refused');
          return;
        }
        if (router.currentRoute.value !== initialRoute || !await confirmHandoff() ||
            !handoffCurrent() || router.currentRoute.value !== initialRoute) return;
        const navigation = await router.push(targetRoute);
        if (navigation === undefined && router.currentRoute.value.path === targetRoute &&
            routeFeedback && !routeFeedback[3] && shown !== true && shown.stableOrdinaryEpoch === routeFeedback[5] &&
            await confirmHandoff() && handoffCurrent() && router.currentRoute.value.path === targetRoute) {
          sendKeyFeedback('ChangeTabs', null, routeFeedback);
        }
        return;
      }
      if(item.action==='windows.thisPc'||item.action==='windows.browser'||item.action==='windows.taskView'){
        const {permit,current,check,confirm}=pinActionPower();
        check();
        const ok=item.action==='windows.taskView'?await shell.taskView(permit.wire,signal):
          await invoke<boolean>('radial.openWindowsTarget',{target:item.action,...permit.wire},{timeoutMs:6000,signal});
        if(ok!==true)throw new Error('Windows 未确认接受操作。');
        await confirm();
        if (await result(true, '已发送到 Windows', { feedbackProof: 'windows-accepted' }, permit.wire) !== true) {
          await actionPower(signal => powerLifecycle.get(undefined, signal)).catch(() => undefined);
          throw powerChanged();
        }
        if(current())await close();
        return;
      }
      throw Error('当前菜单动作不可执行。');
    } catch (error) {
      failed = true;
      // Release the renderer's pending action. Control state travels in scoped results or frames.
      if (session === s) await result(false, (error as Error).message).catch(() => undefined);
    } finally {
      s.pending = false;
      if (session === s) {
        if (failed) void refreshAfterFailure?.();
        if (levelWriteUnconfirmed) {
          // A write can take effect before its receipt loses admission. Require a fresh source
          // sample before accepting another level action, even on the same wheel.
          s.levelSources = {};
          s.levelPreparation = undefined;
        }
        void loadLevels(s);
      }
    }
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
    const pad = pendingPad;
    const owner = session;
    if (pad && owner && snapshot.publicationRevision !== undefined && snapshot.publicationRevision >= pad.publication) {
      pendingPad = null;
      const live = getSharedPowerLifecycle();
      if (!pad.connected && live?.known === true && !live.scopeReadbackPending && !live.publicationAdmissionReused &&
          live.publicationRevision === pad.publication && admissionCurrent(owner, live) &&
          sharedPowerWriteScope(live)?.every((value, index) => value === pad.scope[index])) void close();
    }
    if (session?.tdpPreparation && session.tdpPreparation.state !== 'accepted') void loadTdp(session);
    if (session?.levelPreparation && session.levelPreparation.state !== 'accepted') void loadLevels(session);
  },{observeSuspendSerial:true,observeNotificationSequence:true,observePublicationRevision:true,onReadyRecheck:()=>{if(isNativeRuntime)touchDemand.reconcile();}}),onPowerSourceNotification('immediate',()=>{void close();})];
  const offPad = on<{ connected?: boolean; inputReceiptPowerScope?: unknown; inputReceiptPowerPublicationRevision?: unknown }>('gamepad.state', data => {
    const owner = session;
    if (!owner || typeof data?.connected !== 'boolean') return;
    if (!isNativeRuntime) {
      if (!data.connected) void close();
      return;
    }
    const power = getSharedPowerLifecycle();
    if (power?.known !== true || power.scopeReadbackPending || !admissionCurrent(owner, power)) return;
    const scope = sharedPowerWriteScope(power);
    const wire = data.inputReceiptPowerScope;
    const publication = data.inputReceiptPowerPublicationRevision;
    if (!scope || !Array.isArray(wire) || wire.length !== 3 || !scope.every((value, index) => value === wire[index]) ||
        typeof publication !== 'number' || !Number.isSafeInteger(publication) || publication < 0 ||
        power.publicationRevision === undefined || publication < power.publicationRevision ||
        (pendingPad && publication < pendingPad.publication)) return;
    if (publication === power.publicationRevision) {
      if (!data.connected && !power.publicationAdmissionReused) void close();
      return;
    }
    const request = !data.connected && (pendingPad?.publication !== publication || pendingPad.connected);
    pendingPad = { scope, publication, connected: data.connected };
    if (request) requestSharedPowerLifecycleReconcile('radial-pad-disconnect-publication');
  });
  const settingsChanged=()=>{void close();if(isNativeRuntime)void touchDemand.refresh();};window.addEventListener('ymcc:radial-settings-changed',settingsChanged);
  if(isNativeRuntime)void touchDemand.refresh();
  return {stop(){if(ended)return;ended=true;touchDemand.stop();utilityActions.stop();offUtility();inputActions.stop();offInput();fanActions.stop();offFanDisplay();offFanGate();offSummon();offIntent();offClosed();offPower.forEach(off=>off());offPad();stopHeartbeat();window.removeEventListener('ymcc:radial-settings-changed',settingsChanged);void close();}};
}
