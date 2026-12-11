import { watch } from 'vue';
import { powerLifecycle } from './api';
import { beginSharedPowerLifecycleReadback, getSharedPowerLifecycle, isSharedPowerLifecycleAdmitted, onSharedPowerLifecycle, sharedPowerWriteScope, type SharedPowerLifecycleSnapshot } from './powerLifecycleState';
import { isGameStatusCurrent, isCurrentGameTarget, subscribeGameTargetReadiness, type DetectedGame } from './gamedetect';
import { powerSourceMode } from './powerSource';
import { readSettingsSection,saveSettingsSection,updateSettings,rememberOrdinaryPerformancePreferences,getSettingsGeneration,assertSettingsGeneration, type UnifiedSettings } from './settingsRepository';
import { detectPerformanceTemplate, detectPowerModeReliable,reconcileRtssFrameLimit } from './yeman';
import { getPolicyGame,gamePolicyKey,isPolicyGameInitialized } from './gamePolicyTarget';
import { FRAME_RATE_DEFAULTS,frameRatePair,frameRateSetting,dedicatedFrameRatePair,type FrameRatePair,type FrameRateSide } from './frameRateModel';
import { loadGameCustomConfig } from './performanceSchedule';
import { getFloatInfo,setFloatTarget,setFloatRtssLinked } from './autofloat';
export * from './frameRateModel';
const listeners=new Set<(pair:FrameRatePair)=>void>();
let writeQueue:Promise<void>=Promise.resolve();
const frameTargetCurrent=(target:DetectedGame|null)=>isGameStatusCurrent() && (target ? isCurrentGameTarget(target) : getPolicyGame()===null);
export function onFrameRatesChanged(listener:(pair:FrameRatePair)=>void):()=>void {listeners.add(listener);return ()=>listeners.delete(listener);}
function legacyFrameRatePair(rates:UnifiedSettings['rtss']['frameRates'],tdp:UnifiedSettings['tdp'],schedule:UnifiedSettings['performanceSchedule']):FrameRatePair {
  const legacy=(side:FrameRateSide)=>{
    const active=schedule.active?.[side];
    const profile=active===undefined?undefined:schedule.profiles?.[side]?.[active];
    if((schedule.enabled===true || (schedule.configured===true && schedule.enabled===undefined)) && typeof profile?.fpsTarget==='number')return profile.fpsTarget;
    return typeof tdp.fpsLimit==='number'?tdp.fpsLimit:FRAME_RATE_DEFAULTS[side];
  };
  return frameRatePair(rates,legacy('ac'),legacy('dc'));
}
// A display transaction may supply its own current RTSS read. Ordinary callers
// keep the original fresh reader; no resolved section is retained here.
export async function loadGlobalFrameRates(readRtss:()=>Promise<UnifiedSettings['rtss']>=()=>readSettingsSection('rtss'),isCurrent:()=>boolean=()=>true,readTemplate=detectPerformanceTemplate):Promise<FrameRatePair> {
  const generation=getSettingsGeneration();
  const checkRead=()=>{
    if(!isCurrent())return false;
    assertSettingsGeneration(generation);
    return true;
  };
  const current=await readRtss();
  // A retired settings read cannot start another probe or legacy lookup.
  if(!checkRead())return frameRatePair(current.frameRates);
  if(current.frameRates && current.frameRates.ac && current.frameRates.dc){
    if(current.templateDefaults===true && typeof readTemplate==='function'){
      const template=await readTemplate();
      if(!checkRead())return frameRatePair(current.frameRates);
      return frameRatePair(null,template==='desktop'?200:120,60);
    }
    return frameRatePair(current.frameRates);
  }
  const [tdp,schedule]=await Promise.all([readSettingsSection('tdp'),readSettingsSection('performanceSchedule')]);
  if(!checkRead())return frameRatePair(current.frameRates);
  return legacyFrameRatePair(current.frameRates,tdp,schedule); // migration is read-only until a real save/apply boundary
}
type FrameRateRestoreScope = {
  read<T>(work: () => Promise<T>): Promise<T>;
  check(): void;
  admitted(): boolean;
};
export async function ensureGlobalFrameRates(restore?: FrameRateRestoreScope):Promise<FrameRatePair> {
  const generation=getSettingsGeneration(), target=getPolicyGame();
  const read=<T>(work:()=>Promise<T>)=>restore ? restore.read(work) : work();
  const check=()=>{ assertSettingsGeneration(generation); restore?.check(); };
  const currentRead=()=>getSettingsGeneration()===generation && (restore?.admitted() ?? true);
  const run=writeQueue.then(async()=>{
    check();
    const current=await read(()=>readSettingsSection<any>('rtss'));
    check();
    const pair=await read(()=>loadGlobalFrameRates(async()=>current,currentRead));
    check();
    if((!current.frameRates?.ac || !current.frameRates?.dc) && frameTargetCurrent(target)){
      const framePreimage=JSON.stringify(current.frameRates);
      const migratedPair=JSON.stringify(pair);
      await saveSettingsSection('rtss',{frameRates:pair,templateDefaults:false},generation,{origin:'runtime'},latest=>{
        check();
        if(!frameTargetCurrent(target))throw new Error('outdated');
        if(latest && (latest.rtss.templateDefaults!==current.templateDefaults || JSON.stringify(latest.rtss.frameRates)!==framePreimage))
          throw new Error('frame settings changed');
        if(latest && JSON.stringify(legacyFrameRatePair(latest.rtss.frameRates,latest.tdp,latest.performanceSchedule))!==migratedPair)
          throw new Error('legacy frame settings changed');
      });
      check();
      if(!frameTargetCurrent(target))throw new Error('outdated');
    }
    return pair;
  });writeQueue=run.then(()=>{},()=>{});return run;
}
export async function saveGlobalFrameRate(side:FrameRateSide,value:unknown,power?:Parameters<typeof updateSettings>[2],verifyOwner?:()=>void,expected?:FrameRatePair[FrameRateSide]):Promise<FrameRatePair> {
  const generation=getSettingsGeneration(), target=getPolicyGame();
  const verify=()=>{power?.check();assertSettingsGeneration(generation);if(!frameTargetCurrent(target))throw new Error("当前游戏状态未确认，请重新调整");};
  const verifyBeforeSave=()=>{verify();verifyOwner?.();};
  verifyBeforeSave();
  // Capture submitted fields before waiting for other AC/DC writes.
  const requested=value && typeof value==='object'?{...value}:value;
  const expectedSide=expected && {...expected};
  const run=writeQueue.then(async()=>{
    verifyBeforeSave();
    let resolvedTemplate=false;
    const reference=await loadGlobalFrameRates(undefined,()=>{verifyBeforeSave();return true;},async()=>{
      const template=await detectPerformanceTemplate();
      resolvedTemplate=true;
      return template;
    });let pair!:FrameRatePair;
    verifyBeforeSave();
    await updateSettings(settings=>{
      verifyBeforeSave();
      const rates=settings.rtss.frameRates;
      if(rates?.ac && rates?.dc && settings.rtss.templateDefaults===true && !resolvedTemplate)
        throw new Error('帧率模板已变化，请重新调整');
      const before=rates?.ac && rates?.dc
        ? frameRatePair(settings.rtss.templateDefaults===true ? reference : rates)
        : legacyFrameRatePair(rates,settings.tdp,settings.performanceSchedule);
      const latest=before[side];
      if(expectedSide && (latest.fps!==expectedSide.fps || latest.lastFps!==expectedSide.lastFps ||
        latest.ceiling!==expectedSide.ceiling))throw Error('FRAME_MIRROR_SOURCE_CHANGED');
      pair=frameRatePair(before);pair[side]=frameRateSetting(requested,before[side]);
      settings.rtss={...settings.rtss,frameRates:pair as any,templateDefaults:false};
      if(settings.extensions?.bootModes!==undefined)rememberOrdinaryPerformancePreferences(settings,{frames:before},{frames:pair});
    },{},power);
    verify();
    for(const listener of [...listeners]){try{listener(frameRatePair(pair));}catch{/* observer failure cannot turn durable save into failure */}}return pair;
  });writeQueue=run.then(()=>{},()=>{});return run;
}
export async function effectiveFrameRates(isCurrent:()=>boolean=()=>true,access:'ensure'|'read-only'|'runtime'='ensure'):Promise<{pair:FrameRatePair;identity:string;dedicated:boolean;target:DetectedGame|null}> {
  const generation=getSettingsGeneration(),game=getPolicyGame();
  const targetCurrent=()=>isCurrent() && frameTargetCurrent(game);
  const pair=await loadGlobalFrameRates(undefined,targetCurrent);
  if(!isCurrent())return {pair,identity:'',dedicated:false,target:null};
  assertSettingsGeneration(generation);
  if(!frameTargetCurrent(game))throw new Error('frame-rate target changed');
  if(!game)return {pair,identity:'',dedicated:false,target:null};
  const custom=await (access==='ensure' ? loadGameCustomConfig()
    : loadGameCustomConfig('read-only',{requireReady:true,displayCurrent:isCurrent}));
  if(!isCurrent())return {pair,identity:'',dedicated:false,target:null};
  assertSettingsGeneration(generation);
  if(!frameTargetCurrent(game))throw new Error('frame-rate target changed');
  const key=gamePolicyKey(game),entry=custom.entries[key];
  const dedicated=!!entry && entry.enabled!==false && custom.rtss[key]?.enabled!==false;
  return {pair:dedicated?dedicatedFrameRatePair(custom.rtss[key],pair):pair,identity:`${game.pid}:${game.processCreated}`,dedicated,target:game};
}
let applyQueue:Promise<void>=Promise.resolve();
export type ExplicitFrameRateEdit = Readonly<{ side: FrameRateSide; dedicated: boolean; fps?: number }>;
type ExpectedFramePolicy = Readonly<{ side: FrameRateSide; dedicated: boolean; fps: number; lastFps: number }>;
export function applyIndependentFrameRates(isCurrent:()=>boolean=()=>true, reloadAfterWake=false, edit?: ExplicitFrameRateEdit, expected?: ExpectedFramePolicy):Promise<boolean> {
  const submittedEdit=edit && {...edit};
  const submittedPolicy=expected && {...expected};
  const settingsAtStart=getSettingsGeneration();
  const targetAtStart=getPolicyGame();
  let powerAtStart:SharedPowerLifecycleSnapshot|null=null, revoked=false;
  let confirmedPublication:number|undefined;
  const lifecycleRead=new AbortController();
  let retireRead!:()=>void;
  const retiredRead=new Promise<undefined>(resolve=>{retireRead=()=>resolve(undefined);});
  const readCurrent=<T>(work:Promise<T>)=>Promise.race([work,retiredRead]);
  let stopSource:(()=>void)|undefined;
  const retire=()=>{
    if(revoked)return;
    revoked=true;
    retireRead();
    lifecycleRead.abort();
  };
  const observeSide=(side:FrameRateSide)=>watch(()=>powerSourceMode.value,mode=>{
    if(mode!==null && mode!==side)retire();
  },{flush:'sync',immediate:true});
  // Side-bound requests must not acquire a new admission while waiting in the queue.
  const submittedSide=submittedEdit?.side??submittedPolicy?.side;
  if(submittedSide)stopSource=observeSide(submittedSide);
  const sameNativeScope=(a:SharedPowerLifecycleSnapshot,b:SharedPowerLifecycleSnapshot)=>
    a.generation===b.generation && a.observedNotificationSequence===b.observedNotificationSequence && a.suspendSerial===b.suspendSerial;
  // Capture before joining the write queue. A later Ready cannot renew an old request.
  const stopPower=onSharedPowerLifecycle(snapshot=>{
    if(!isSharedPowerLifecycleAdmitted(snapshot) || powerAtStart && (!sameNativeScope(powerAtStart,snapshot) ||
      (powerAtStart.admissionRevision??0)!==(snapshot.admissionRevision??0)) ||
      (confirmedPublication!==undefined && snapshot.publicationRevision!==confirmedPublication)){
      retire();
    }else powerAtStart??=snapshot;
  },{observeNotificationSequence:true,observeSuspendSerial:true,observePublicationRevision:true});
  // Losing readiness retires this request even if the same game is confirmed again.
  const stopTarget=subscribeGameTargetReadiness(ready=>{if(!ready)retire();});
  const admitted=()=>!revoked && isCurrent() && getSettingsGeneration()===settingsAtStart && frameTargetCurrent(targetAtStart);
  const run=applyQueue.then(async()=>{
    if(!isPolicyGameInitialized() || !admitted())return false;
    const acceptReadback=beginSharedPowerLifecycleReadback({confirmReady:true});
    const lifecycle=await readCurrent(powerLifecycle.get(undefined,lifecycleRead.signal).catch(()=>null));
    if(!lifecycle || revoked)return false;
    // Native may observe the next scope before its notification reaches the UI.
    acceptReadback(lifecycle);
    if(lifecycle.known!==true || !isSharedPowerLifecycleAdmitted(lifecycle) || !admitted() || powerAtStart && !sameNativeScope(powerAtStart,lifecycle))return false;
    const confirmed=getSharedPowerLifecycle();
    if(!confirmed || confirmed.known!==true || !sameNativeScope(confirmed,lifecycle) ||
      lifecycle.publicationRevision===undefined || lifecycle.publicationRevision!==confirmed.publicationRevision)return false;
    const powerScope=sharedPowerWriteScope(confirmed);
    if(!powerScope)return false;
    powerAtStart??=confirmed;
    // RTSS writes and reloads require this exact Native publication. Updates
    // before the readback is confirmed may still be used in the same scope.
    confirmedPublication=confirmed.publicationRevision;
    const side=await readCurrent(detectPowerModeReliable());
    if(!side || !admitted() || (submittedSide && side!==submittedSide))return false;
    // Do not let a round trip back to this side renew the original request.
    stopSource??=observeSide(side);
    if(!admitted())return false;
    // A revocable runtime observation can use legacy settings, but cannot migrate them.
    const state=await readCurrent(effectiveFrameRates(admitted,'runtime'));
    if(!state)return false;
    const targetCurrent=()=>admitted() && (state.target ? isCurrentGameTarget(state.target) : getPolicyGame()===null);
    if(!targetCurrent() || (await readCurrent(detectPowerModeReliable()))!==side || !targetCurrent())return false;
    // Editing another power bank/owner only saves its preferences. It must
    // not report a dispatch or push an unrelated live cap.
    if(submittedEdit && (submittedEdit.side!==side || submittedEdit.dedicated!==state.dedicated))return false;
    const value=state.pair[side];
    if(submittedEdit?.fps!==undefined && submittedEdit.fps!==value.fps)return false;
    // The resident must not acknowledge one policy using a different readback.
    if(submittedPolicy && (submittedPolicy.side!==side || submittedPolicy.dedicated!==state.dedicated ||
      submittedPolicy.fps!==value.fps || submittedPolicy.lastFps!==value.lastFps))return false;
    const current=()=>targetCurrent() && (powerSourceMode.value===null || powerSourceMode.value===side);
    if(!current())return false;
    setFloatRtssLinked(false);
    const settled=await reconcileRtssFrameLimit(value.fps,current,retiredRead,powerScope,confirmedPublication,!!submittedEdit || reloadAfterWake);
    // Offline settles the automatic preference without a perpetual retry.
    // Explicit callers must never expose this as a live SDK receipt.
    if(settled==='unconfirmed' || (settled==='offline' && submittedEdit) || !current())return false;
    if(!current() || (await readCurrent(detectPowerModeReliable()))!==side)return false;
    if(!current())return false;
    const optimizer=getFloatInfo();
    if(optimizer.enabled && optimizer.target!==value.fps)await setFloatTarget(value.fps,'runtime');
    return current();
  }).finally(()=>{stopSource?.();stopTarget();stopPower();});applyQueue=run.then(()=>{},()=>{});return run;
}

export function publishFrameRatesChanged(pair: FrameRatePair): void {
  for (const listener of [...listeners]) { try { listener(frameRatePair(pair)); } catch { /* observer isolation */ } }
}
