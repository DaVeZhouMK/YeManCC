import {invoke,on} from './ipc';

export interface SharedPowerLifecycleSnapshot {
  phase:'ready'|'suspending'|'suspended'|'resuming';
  generation:number;
  suspendSerial?:number;
  inputReady?:boolean;
  /** The current Fan wake projected by Native; the Fan gate still decides writes. */
  fanWakeGeneration?:number;
  /** Optional Fan startup candidate; never a device write grant. */
  fanStartupWakeGeneration?:number;
  /** Opaque Native boundary for a replayable candidate. Never a write grant. */
  fanStartupWakeBoundary?:string;
  hardwareWritesAllowed?:boolean;
  /** Native's F5 receipt; distinct from the public Ready commit. */
  resumeReady?:boolean;
  /** The current committed wake requires the renderer to reset input edges. */
  gamepadUiRestart?:boolean;
  /** Monotonic completion revision for the current admitted sleep boundary. */
  gameWakeRecoveryRevision?:number;
  /** Native ordering witness for an explicit withdrawal, consumed before replay. */
  gameWakeRecoveryRevokedThrough?:number;
  /** False denies admission even if the retained diagnostic phase is Ready. */
  known?:boolean;
  publicationRevision?:number;
  observedNotificationSequence?:number;
  notificationPending?:boolean;
  /** Local projection: a newer scoped hint still needs matching Native evidence. */
  scopeReadbackPending?:true;
  /** Renderer-local revocation marker, independent of the Native write scope. */
  admissionRevision?:number;
  /** This Native publication also belonged to an earlier renderer admission. */
  publicationAdmissionReused?:true;
}
/** Presentation Ready is independent of device/input/hardware admission. */
export function isUiPowerReady(state:SharedPowerLifecycleSnapshot|null|undefined):boolean {
  return !!state&&state.known!==false&&state.phase==='ready'&&
    state.notificationPending!==true&&state.scopeReadbackPending!==true;
}

// Public admission is separate from diagnostic Ready and controller presence.
export function isSharedPowerLifecycleAdmitted(state:SharedPowerLifecycleSnapshot|null|undefined):boolean {
  return !!state&&state.known!==false&&state.phase==='ready'&&
    state.hardwareWritesAllowed===true&&state.notificationPending!==true;
}

// The write scope follows notification ingress and Suspend, independent of
// metadata-only publications in the same Ready period.
export type SharedPowerWriteScope = readonly [generation: number, suspendSerial: number, notificationSequence: number];

export function sharedPowerWriteScope(power: SharedPowerLifecycleSnapshot | null): SharedPowerWriteScope | null {
  if (!power || !isSharedPowerLifecycleAdmitted(power)) return null;
  const { generation, suspendSerial, observedNotificationSequence } = power;
  if (!Number.isSafeInteger(generation) || generation <= 0 ||
      suspendSerial === undefined || !Number.isSafeInteger(suspendSerial) || suspendSerial < 0 ||
      observedNotificationSequence === undefined || !Number.isSafeInteger(observedNotificationSequence) || observedNotificationSequence < 0) return null;
  return [generation, suspendSerial, observedNotificationSequence];
}

function formatPowerOperationKey(scope: SharedPowerWriteScope, admissionRevision: number): string {
  return `${scope[0]}:${scope[1]}:${scope[2]}:${admissionRevision}`;
}

/** Local operation identity; keep the Native write scope unchanged on the wire. */
export function sharedPowerOperationKey(power: SharedPowerLifecycleSnapshot | null): string | undefined {
  const scope = sharedPowerWriteScope(power);
  return scope ? formatPowerOperationKey(scope, power?.admissionRevision ?? 0) : undefined;
}

export function captureSharedPowerPublicationPermit(read = getSharedPowerLifecycle) {
  const power = read();
  const powerScope = sharedPowerWriteScope(power);
  const powerPublicationRevision = power?.publicationRevision;
  if (!powerScope || power?.known !== true || power.scopeReadbackPending ||
      typeof powerPublicationRevision !== 'number' || !Number.isSafeInteger(powerPublicationRevision) || powerPublicationRevision < 0) return null;
  // Keep the operation key and its wire scope bound to the same snapshot.
  const operationKey = formatPowerOperationKey(powerScope, power.admissionRevision ?? 0);
  return { operationKey, wire: { powerScope, powerPublicationRevision }, current: () => {
    const live = read();
    return live?.known === true && !live.scopeReadbackPending && live.publicationRevision === powerPublicationRevision &&
      sharedPowerOperationKey(live) === operationKey;
  } };
}

/** Identity for observations bound to a single admitted Native publication. */
export function sharedPowerPublicationKey(power: SharedPowerLifecycleSnapshot | null): string | undefined {
  const permit = captureSharedPowerPublicationPermit(() => power);
  return permit ? `${permit.operationKey}:${permit.wire.powerPublicationRevision}` : undefined;
}

/** Semantic navigation uses presentation Ready and the original Native read scope. */
export function gamepadUiActionPowerCurrent(provenance: unknown, power: SharedPowerLifecycleSnapshot | null): boolean {
  if (!provenance || typeof provenance !== 'object' || !power || !isUiPowerReady(power)) return false;
  const { inputPowerScope, inputPowerPublicationRevision } = provenance as Record<string, unknown>;
  return Array.isArray(inputPowerScope) && inputPowerScope.length === 3 &&
    inputPowerScope.every(value => Number.isSafeInteger(value) && value >= 0) &&
    inputPowerScope[0] > 0 && inputPowerScope[0] === power.generation &&
    inputPowerScope[1] === power.suspendSerial && inputPowerScope[2] === power.observedNotificationSequence &&
    typeof inputPowerPublicationRevision === 'number' && Number.isSafeInteger(inputPowerPublicationRevision) &&
    inputPowerPublicationRevision >= 0 && typeof power.publicationRevision === 'number' &&
    power.publicationRevision >= inputPowerPublicationRevision;
}

/** Delivery can prove only that an existing Ready scope matches the producer. */
export function gyroTelemetryReceiptCurrent(receipt: unknown, power: SharedPowerLifecycleSnapshot | null): boolean {
  if (!receipt || typeof receipt !== 'object' || !isUiPowerReady(power)) return false;
  const scope = sharedPowerWriteScope(power);
  const original = (receipt as { inputReceiptPowerScope?: unknown }).inputReceiptPowerScope;
  return !!scope && Array.isArray(original) && original.length === 3 &&
    original[0] === scope[0] && original[1] === scope[1] && original[2] === scope[2];
}

type Listener=(state:SharedPowerLifecycleSnapshot)=>void;
type FanSuspendNotice={generation:number;scope:'fan-only';resumeCatchup:boolean};
type FanSuspendListener=(notice:FanSuspendNotice)=>void;
type FanOnlyWakeScope={generation:number;suspendSerial:number;sequence:number;revision:number;fanGeneration:number};
type DirectDenial={generation:number;suspendSerial:number;sequence:number;revision:number;writes:boolean;f5:boolean;fanWake:boolean;fanStartup:boolean};
const hasF5=(state:SharedPowerLifecycleSnapshot|null)=>
  state?.known===true&&state.notificationPending!==true&&state.resumeReady===true;
export interface SharedPowerLifecycleDependencies {
  read:(signal:AbortSignal)=>Promise<unknown>;
  listen:(name:string,listener:(value:unknown)=>void)=>()=>void;
  clock?:{setTimeout:(callback:()=>void,delay:number)=>unknown;clearTimeout:(timer:unknown)=>void};
}

// This source observes native facts only. It never commits wake, opens devices,
// or retries business operations. The first/last subscriber owns its lifetime.
export function createSharedPowerLifecycleSource(deps:SharedPowerLifecycleDependencies) {
  const clock=deps.clock??{
    setTimeout:(callback:()=>void,delay:number)=>globalThis.setTimeout(callback,delay),
    clearTimeout:(timer:unknown)=>globalThis.clearTimeout(timer as ReturnType<typeof setTimeout>),
  };
  const listeners=new Set<Listener>();
  const notificationListeners=new Set<Listener>();
  const publicationRevisionListeners=new Set<Listener>();
  const gameWakeRecoveryListeners=new Set<Listener>();
  const fanWakeListeners=new Set<Listener>();
  const fanSuspendListeners=new Map<Listener,FanSuspendListener>();
  const fanWakeRepublishListeners=new Map<Listener,Listener>();
  const suspendListeners=new Set<Listener>();
  const readyRecheckListeners=new Map<Listener,Listener>();
  const lastPublicationDelivery=new WeakMap<Listener,number>();
  let fanRepublishDispatch=0;
  let fanRepublishInFlight:{value:SharedPowerLifecycleSnapshot;owner:number;delivery:number;evidence:number}|null=null;
  const confirmations=new Map<Listener,number>();
  const retryDelays=[1000,2000,5000,15000,30000];
  const hints=new Set<string>();
  let snapshot:SharedPowerLifecycleSnapshot|null=null;
  let readbackFloor:{generation:number;suspendSerial:number;notificationSequence:number;fencedReady:boolean;legacyReady?:true;legacyPending?:true}|null=null;
  let directDenial:DirectDenial|null=null;
  let denialRevision=0;
  let stops:Array<()=>void>=[],epoch=0,observation=0,committedGeneration=0;
  let readyObservation=0;
  function advanceObservation(fanOnly=false) {
    ++observation;
    if(!fanOnly)++readyObservation;
  }
  let webViewRecoveryGeneration=0;
  let publicationRevision=-1,authoritySeen=false,orderedAuthoritySeen=false,requestVersion=0;
  let notificationSequence=-1,deliverySerial=0,publicationDispatch=0,fanEvidenceSerial=0;
  let latestFanOnlyWake:FanOnlyWakeScope|null=null,dispatchingFanOnlyWake:FanOnlyWakeScope|null=null;
  let fanSuspendProof:{wake:FanOnlyWakeScope;delivery:number;evidence:number}|null=null;
  let fanCloseGeneration=0,fanCloseKinds=0;
  let inFlight:AbortController|null=null;
  let settledRead:AbortController|null=null;
  let started=false,queued=false,followup=false,reconcileDemand=false,reconcileVersion=0;
  let revisionRetry:{scope:SharedPowerWriteScope;revision:number;version:number}|null=null;
  let renewalReadVersion=0;
  let expeditedRenewal:DirectDenial|null=null;
  const needsRead=()=>reconcileDemand||renewalReadVersion!==0||confirmations.size>0;
  let retryTimer:unknown=null,retryStep=0,retrySerial=0;
  let retryReadScope:SharedPowerWriteScope|null=null;
  const counters={readStarted:0,readKnown:0,readUnknown:0,readStale:0,readFailed:0,authorityEvents:0,published:0,confirmationDelivered:0};
  const count=(key:keyof typeof counters)=>{counters[key]=Math.min(1000000000,counters[key]+1);};
  const metric=(value:unknown)=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?value:null;
  let lastObservation={source:'none',outcome:'never',generation:null as number|null,publicationRevision:null as number|null,
    observedNotificationSequence:null as number|null,requestVersion:0,lifetimeEpoch:0};
  function record(source:string,outcome:string,value:unknown=snapshot,requested=requestVersion) {
    const state=value&&typeof value==='object'?value as Partial<SharedPowerLifecycleSnapshot>:null;
    lastObservation={source,outcome,generation:metric(state?.generation),publicationRevision:metric(state?.publicationRevision),
      observedNotificationSequence:metric(state?.observedNotificationSequence),requestVersion:requested,lifetimeEpoch:epoch};
  }
  const active=()=>started&&listeners.size>0;
  const copy=()=>snapshot?{...scopedPowerView(snapshot)}:null;
  function scopedFanProofMatches(state:SharedPowerLifecycleSnapshot|null,revisionOrder:'same'|'same-or-newer'|'same-or-older'='same'):boolean {
    const proof=fanSuspendProof;
    return !!state&&!!proof&&proof.delivery===deliverySerial&&proof.evidence===fanEvidenceSerial&&
      proof.wake.generation===state.generation&&proof.wake.suspendSerial===state.suspendSerial&&
      proof.wake.sequence===state.observedNotificationSequence&&
      (proof.wake.revision===state.publicationRevision||
        (state.publicationRevision!==undefined&&(
          revisionOrder==='same-or-newer'&&proof.wake.revision<state.publicationRevision||
          revisionOrder==='same-or-older'&&proof.wake.revision>state.publicationRevision)));
  }
  function revokeScopedFanProof() {
    if(!fanSuspendProof)return;
    fanSuspendProof=null;
    ++fanEvidenceSerial;
  }
  function forgetOlderFanEvidence(state:SharedPowerLifecycleSnapshot,generation:number):boolean {
    const oldWake=state.fanWakeGeneration!==undefined&&state.fanWakeGeneration<generation;
    const oldOffer=state.fanStartupWakeGeneration!==undefined&&state.fanStartupWakeGeneration<generation;
    if(oldWake)delete state.fanWakeGeneration;
    if(oldOffer){delete state.fanStartupWakeGeneration;delete state.fanStartupWakeBoundary;}
    return oldWake||oldOffer;
  }
  function isSharedFanSuspendSuperseded(generation:number):boolean {
    const current=snapshot&&scopedPowerView(snapshot);
    if(!current||current.known!==true||current.notificationPending||current.scopeReadbackPending)return false;
    if(current.fanWakeGeneration===generation)return true;
    // The scoped receipt can retire an older Close notice without becoming a Ready fact.
    const proof=fanSuspendProof;
    return !!proof&&proof.delivery===deliverySerial&&proof.evidence===fanEvidenceSerial&&
      proof.wake.fanGeneration===generation&&proof.wake.generation===current.generation&&
      proof.wake.suspendSerial===(current.suspendSerial??-1)&&proof.wake.sequence===notificationSequence&&
      proof.wake.revision>=publicationRevision;
  }
  // Export diagnostics from cached values only; this must never renew demand.
  function getSharedPowerLifecycleDiagnostics() {
    return {schemaVersion:1,source:'frontend-shared-power-lifecycle',active:active(),lifetimeEpoch:epoch,subscriberCount:listeners.size,
      snapshot:copy(),read:{inFlight:inFlight!==null,queued,followup,demand:needsRead(),retryStep,retryTimerActive:retryTimer!==null,pendingReadyConfirmations:confirmations.size},
      counters:{...counters},lastObservation:{...lastObservation}};
  }
  function notify(listener:Listener,value:SharedPowerLifecycleSnapshot) {
    try{listener({...scopedPowerView(value)});}catch{/* One consumer cannot block other observers. */}
  }
  function same(a:SharedPowerLifecycleSnapshot|null,b:SharedPowerLifecycleSnapshot) {
    return !!a&&a.phase===b.phase&&a.generation===b.generation&&a.known===b.known&&
      a.inputReady===b.inputReady&&a.hardwareWritesAllowed===b.hardwareWritesAllowed&&a.resumeReady===b.resumeReady&&
      a.gamepadUiRestart===b.gamepadUiRestart&&a.notificationPending===b.notificationPending&&
      a.scopeReadbackPending===b.scopeReadbackPending;
  }
  function sameFanEvidence(a:SharedPowerLifecycleSnapshot|null,b:SharedPowerLifecycleSnapshot) {
    return a?.fanWakeGeneration===b.fanWakeGeneration&&a?.fanStartupWakeGeneration===b.fanStartupWakeGeneration&&
      a?.fanStartupWakeBoundary===b.fanStartupWakeBoundary;
  }
  function ordinal(value:unknown):value is number {
    return typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
  }
  function coversReadbackFloor(state:SharedPowerLifecycleSnapshot):boolean {
    return !readbackFloor||(state.generation>=readbackFloor.generation&&
      (state.suspendSerial??-1)>=readbackFloor.suspendSerial&&
      (state.observedNotificationSequence??-1)>=readbackFloor.notificationSequence);
  }
  function clearRecoveryAdmission(denied:SharedPowerLifecycleSnapshot) {
    if(denied.resumeReady===true||(denied.phase==='resuming'&&denied.resumeReady!==false))denied.resumeReady=false;
    if(denied.hardwareWritesAllowed===true)denied.hardwareWritesAllowed=false;
    if(denied.inputReady===true)denied.inputReady=false;
    if(denied.gamepadUiRestart===true)denied.gamepadUiRestart=false;
    delete denied.gameWakeRecoveryRevision;
    delete denied.gameWakeRecoveryRevokedThrough;
    delete denied.fanWakeGeneration;
    delete denied.fanStartupWakeGeneration;
    delete denied.fanStartupWakeBoundary;
    return denied;
  }
  function withoutScopedAdmission(state:SharedPowerLifecycleSnapshot):SharedPowerLifecycleSnapshot {
    const denyF5=state.resumeReady===true||(state.phase==='resuming'&&state.resumeReady!==false);
    if(state.scopeReadbackPending&&!denyF5&&state.hardwareWritesAllowed!==true&&state.inputReady!==true&&state.gamepadUiRestart!==true&&
      state.fanWakeGeneration===undefined&&state.fanStartupWakeGeneration===undefined&&
      state.fanStartupWakeBoundary===undefined&&state.gameWakeRecoveryRevision===undefined)return state;
    return clearRecoveryAdmission({...state,scopeReadbackPending:true});
  }
  function scopedPowerView(state:SharedPowerLifecycleSnapshot):SharedPowerLifecycleSnapshot {
    return coversReadbackFloor(state)?state:withoutScopedAdmission(state);
  }
  let admissionRevision=0;
  // Revisions are monotonic across wakes. Only the admitted wake exposes its completion.
  let lastGameWake: {revision:number; generation:number; suspendSerial:number|undefined; withdrawn?:true}|undefined;
  // Retain the last admitted stamp across listener lifetimes. A later subscriber
  // can receive old broadcasts even if it was absent during the revocation.
  let admittedPublication: {stamp:string; admission:number; reused:boolean}|undefined;
  function markPublicationAdmission(value:SharedPowerLifecycleSnapshot) {
    delete value.publicationAdmissionReused;
    if(value.known!==true||value.scopeReadbackPending||!ordinal(value.publicationRevision))return;
    const scope=sharedPowerWriteScope(value);
    if(!scope)return;
    const stamp=`${scope.join(':')}:${value.publicationRevision}`;
    const previous=admittedPublication;
    const reused=previous?.stamp===stamp&&(previous.reused||previous.admission!==admissionRevision);
    admittedPublication={stamp,admission:admissionRevision,reused};
    if(reused)value.publicationAdmissionReused=true;
  }
  function publish(value:SharedPowerLifecycleSnapshot,previous=snapshot&&scopedPowerView(snapshot)) {
    value=scopedPowerView(value);
    // A nested Ready can end this fanout before every listener sees the denial.
    if(isSharedPowerLifecycleAdmitted(previous)&&!isSharedPowerLifecycleAdmitted(value))++admissionRevision;
    value={...value,admissionRevision};
    markPublicationAdmission(value);
    const gameWakeRevision=value.gameWakeRecoveryRevision??0;
    const admitted=isSharedPowerLifecycleAdmitted(value);
    const priorRevision=lastGameWake?.revision??0;
    const sameGameWake=lastGameWake?.generation===value.generation&&lastGameWake.suspendSerial===value.suspendSerial;
    const revokedThrough=value.gameWakeRecoveryRevokedThrough;
    delete value.gameWakeRecoveryRevokedThrough;
    const withdrawsGameWake=admitted&&value.gameWakeRecoveryRevision===0&&
      (revokedThrough===undefined?sameGameWake:revokedThrough>=priorRevision);
    const gameWakeAdvanced=admitted&&gameWakeRevision>priorRevision;
    if(gameWakeAdvanced){
      lastGameWake={revision:gameWakeRevision,generation:value.generation,suspendSerial:value.suspendSerial};
    }else if(withdrawsGameWake){
      lastGameWake={revision:revokedThrough??priorRevision,generation:value.generation,
        suspendSerial:value.suspendSerial,withdrawn:true};
      delete value.gameWakeRecoveryRevision;
    }else if(!admitted||!sameGameWake||lastGameWake?.withdrawn||gameWakeRevision!==priorRevision){
      delete value.gameWakeRecoveryRevision;
      if(admitted&&sameGameWake&&!lastGameWake?.withdrawn&&snapshot?.gameWakeRecoveryRevision===priorRevision&&
        snapshot.observedNotificationSequence===value.observedNotificationSequence){
        value.gameWakeRecoveryRevision=priorRevision;
      }
    }
    const gameWakeChanged=gameWakeAdvanced||(withdrawsGameWake&&previous?.gameWakeRecoveryRevision!==undefined);
    if(value.known!==false&&value.phase==='ready')committedGeneration=Math.max(committedGeneration,value.generation);
    const changed=!same(previous,value);
    const scopeChanged=!!snapshot&&snapshot.observedNotificationSequence!==value.observedNotificationSequence;
    const revisionChanged=previous?.publicationRevision!==value.publicationRevision;
    const fanWakeChanged=!sameFanEvidence(previous,value);
    if(fanWakeChanged)++fanEvidenceSerial;
    const suspendChanged=snapshot?.suspendSerial!==value.suspendSerial;
    const priorRepublish=fanRepublishInFlight;
    const sameRepublishScope=(a:SharedPowerLifecycleSnapshot,b:SharedPowerLifecycleSnapshot)=>
      a.generation===b.generation&&a.suspendSerial===b.suspendSerial&&
      a.observedNotificationSequence===b.observedNotificationSequence&&a.fanWakeGeneration===b.fanWakeGeneration;
    // Reentrant game progress can update the snapshot without duplicating an
    // active Fan delivery. A standalone coalesced publication owes both notices.
    const coveredByFanDelivery=gameWakeChanged&&priorRepublish?.owner===epoch&&
      priorRepublish.delivery===deliverySerial&&priorRepublish.evidence===fanEvidenceSerial&&sameRepublishScope(priorRepublish.value,value);
    const fanWakeRepublished=fanWakeRepublishListeners.size>0&&!changed&&!scopeChanged&&!fanWakeChanged&&!suspendChanged&&!coveredByFanDelivery&&
      value.known===true&&value.notificationPending===false&&value.fanWakeGeneration!==undefined&&
      ordinal(value.publicationRevision)&&value.publicationRevision>(snapshot?.publicationRevision??-1);
    // Always retain ordering metadata for the getter/replay, without turning
    // duplicate publications into another round of business callbacks.
    snapshot={...value};
    // A merged suspend can advance without changing the ordinary Ready fact.
    // Compatibility hints from the previous suspend scope cannot deduplicate it.
    if(changed||suspendChanged)hints.clear();
    if(!changed&&(!scopeChanged||!notificationListeners.size)&&(!revisionChanged||!publicationRevisionListeners.size)&&(!fanWakeChanged||!fanWakeListeners.size)&&
      (!suspendChanged||!suspendListeners.size)&&(!gameWakeChanged||!gameWakeRecoveryListeners.size)&&!fanWakeRepublished)return;
    if(changed)count('published');
    // A consumer can synchronously deliver a newer native fact or restart the
    // subscription lifetime. Never finish an older Ready fanout afterward.
    // Metadata-only observations do not retire delivery to the other clients.
    const delivery=changed?++deliverySerial:deliverySerial,owner=epoch,dispatch=++publicationDispatch;
    const republish=fanWakeRepublished?++fanRepublishDispatch:0,fanEvidence=fanEvidenceSerial;
    const recipients=[...listeners];
    if(fanWakeRepublished)fanRepublishInFlight={value,owner,delivery,evidence:fanEvidence};
    try{
      if(changed||scopeChanged||revisionChanged||fanWakeChanged||suspendChanged||gameWakeChanged){
        for(const listener of recipients){
          if(owner!==epoch||delivery!==deliverySerial||!active())break;
          const scopeListener=notificationListeners.has(listener),fanWakeListener=fanWakeListeners.has(listener);
          const suspendListener=suspendListeners.has(listener);
          if(!listeners.has(listener))continue;
          if(!changed&&!(scopeChanged&&scopeListener)&&!(revisionChanged&&publicationRevisionListeners.has(listener))&&!(fanWakeChanged&&fanWakeListener)&&!(suspendChanged&&suspendListener)&&
            !(gameWakeChanged&&gameWakeRecoveryListeners.has(listener)))continue;
          // Reentrant delivery may already have notified this observer.
          if(suspendListener&&value.suspendSerial!==snapshot?.suspendSerial)continue;
          if((lastPublicationDelivery.get(listener)??0)>dispatch)continue;
          lastPublicationDelivery.set(listener,dispatch);
          // Options determine which changes trigger delivery, not which snapshot a listener receives.
          notify(listener,snapshot!);
        }
      }
      if(fanWakeRepublished)for(const listener of recipients){
        // A newer scope or replacement Fan delivery can arrive from either callback.
        const current=snapshot;
        if(owner!==epoch||delivery!==deliverySerial||!active()||!current||republish!==fanRepublishDispatch||
           fanEvidence!==fanEvidenceSerial||!coversReadbackFloor(current)||!sameRepublishScope(current,value))break;
        const recheck=fanWakeRepublishListeners.get(listener);
        if(recheck)notify(recheck,current);
      }
    }finally{
      if(fanWakeRepublished)fanRepublishInFlight=priorRepublish;
    }
  }
  function validAuthorityFields(state:Partial<SharedPowerLifecycleSnapshot>):boolean {
    if('known' in state&&typeof state.known!=='boolean')return false;
    if('publicationRevision' in state&&!ordinal(state.publicationRevision))return false;
    if('observedNotificationSequence' in state&&!ordinal(state.observedNotificationSequence))return false;
    if('suspendSerial' in state&&!ordinal(state.suspendSerial))return false;
    for(const field of ['inputReady','hardwareWritesAllowed','resumeReady','gamepadUiRestart','notificationPending'] as const){
      if(field in state&&typeof state[field]!=='boolean')return false;
    }
    return true;
  }
  function decode(value:unknown):SharedPowerLifecycleSnapshot|null {
    if(!value||typeof value!=='object')return null;
    const state=value as Partial<SharedPowerLifecycleSnapshot>;
    if(!Number.isSafeInteger(state.generation)||Number(state.generation)<=0||
      !['ready','suspending','suspended','resuming'].includes(String(state.phase))||!validAuthorityFields(state))return null;
    return {phase:state.phase!,generation:state.generation!,
      ...(ordinal(state.suspendSerial)?{suspendSerial:state.suspendSerial}:{}),
      ...(ordinal(state.fanWakeGeneration)&&state.fanWakeGeneration>0?{fanWakeGeneration:state.fanWakeGeneration}:{}),
      ...(ordinal(state.fanStartupWakeGeneration)&&state.fanStartupWakeGeneration>0?{fanStartupWakeGeneration:state.fanStartupWakeGeneration}:{}),
      ...(ordinal(state.fanStartupWakeGeneration)&&state.fanStartupWakeGeneration>0&&
        typeof state.fanStartupWakeBoundary==='string'&&state.fanStartupWakeBoundary.length>0?{fanStartupWakeBoundary:state.fanStartupWakeBoundary}:{}),
      ...(typeof state.inputReady==='boolean'?{inputReady:state.inputReady}:{}),
      ...(typeof state.hardwareWritesAllowed==='boolean'?{hardwareWritesAllowed:state.hardwareWritesAllowed}:{}),
      ...(typeof state.resumeReady==='boolean'?{resumeReady:state.resumeReady}:{}),
      ...(typeof state.gamepadUiRestart==='boolean'?{gamepadUiRestart:state.gamepadUiRestart}:{}),
      ...(state.known===true&&ordinal(state.gameWakeRecoveryRevision)?
        {gameWakeRecoveryRevision:state.gameWakeRecoveryRevision}:{}),
      ...(state.known===true&&state.gameWakeRecoveryRevision===0&&ordinal(state.gameWakeRecoveryRevokedThrough)?
        {gameWakeRecoveryRevokedThrough:state.gameWakeRecoveryRevokedThrough}:{}),
      ...(typeof state.known==='boolean'?{known:state.known}:{}),
      ...(state.publicationRevision!==undefined?{publicationRevision:state.publicationRevision}:{}),
      ...(ordinal(state.observedNotificationSequence)?{observedNotificationSequence:state.observedNotificationSequence}:{}),
      ...(typeof state.notificationPending==='boolean'?{notificationPending:state.notificationPending}:{}),
    };
  }
  // Publications and reads describe native current state, including same-gen
  // corrections. Terminal-generation protection applies only to legacy hints.
  function acceptAuthority(value:unknown,origin:'event'|'shared-read'|'direct-readback',readVersion=requestVersion,gameRevisionAtStart=lastGameWake?.revision??0):'known'|'unknown'|'stale' {
    const event=origin==='event',directRead=origin==='direct-readback';
    // An absent reply is a transport failure, not an explicit Native denial.
    if(!value||typeof value!=='object'||Array.isArray(value))return 'stale';
    const raw=value as Partial<SharedPowerLifecycleSnapshot>;
    const revision=ordinal(raw?.publicationRevision)?raw.publicationRevision:-1;
    const sequence=ordinal(raw?.observedNotificationSequence)?raw.observedNotificationSequence:-1;
    if(revision>=0&&revision<publicationRevision)return 'stale';
    // Callback ingress advances before its UI consumer publishes a revision.
    // A delayed pre-ingress Ready must not reopen that same-revision fence or
    // confirm recovery. Reject before changing either ordering watermark.
    if(sequence>=0&&sequence<notificationSequence)return 'stale';
    const decoded=decode(value);
    const serial=raw?.suspendSerial;
    const completeStamp=revision>=0&&sequence>=0&&ordinal(serial);
    const requiresStamp=orderedAuthoritySeen||readbackFloor!==null;
    // The pending scope already denies recovery. A partial phase receipt
    // cannot advance ordering while we wait for its complete Native receipt.
    if(readbackFloor&&decoded?.known!==false&&decoded&&!completeStamp)return 'stale';
    // An ordered Ready must prove its own scope rather than inherit it from cache.
    if(requiresStamp&&isSharedPowerLifecycleAdmitted(decoded)&&!completeStamp)return 'stale';
    // Once native ingress ordering is established, a delayed legacy envelope
    // cannot remove its fence. Invalid envelopes cannot advance either watermark.
    const ordered=notificationSequence<0||sequence>=0;
    let current=ordered?decoded:null;
    // A partial envelope may still close admission, but cannot grant scoped recovery.
    if(current&&requiresStamp&&!completeStamp)clearRecoveryAdmission(current);
    // Native may explicitly deny with metadata alone. This valid UNKNOWN still
    // fences older receipts, without granting or inventing a phase/generation.
    const metadataUnknown=ordered&&raw?.known===false&&!('generation' in raw)&&!('phase' in raw)&&validAuthorityFields(raw);
    const envelopeAccepted=!!current||metadataUnknown;
    if(current&&snapshot&&current.generation<snapshot.generation)return 'stale';
    // A denial already superseded by a scoped hint cannot retire that hint's read.
    if(envelopeAccepted&&raw?.known===false&&readbackFloor&&
      ((sequence>=0&&sequence<readbackFloor.notificationSequence)||
        (current&&(current.generation<readbackFloor.generation||
          (current.suspendSerial!==undefined&&current.suspendSerial<readbackFloor.suspendSerial)))))return 'stale';
    const coversReadback=!!readbackFloor&&!!current&&coversReadbackFloor(current);
    if(current&&snapshot?.suspendSerial!==undefined){
      if(current.suspendSerial!==undefined&&current.suspendSerial<snapshot.suspendSerial)return 'stale';
      current.suspendSerial??=snapshot.suspendSerial;
    }
    const suspendChanged=!!current&&snapshot?.suspendSerial!==current.suspendSerial;
    const sequenceChanged=envelopeAccepted&&sequence>=0&&sequence!==notificationSequence;
    const unknown=!current||current.known===false||((event||authoritySeen||revision>=0)&&current.known!==true);
    const stamped=!!current&&completeStamp;
    // Keep the public fact, but not Fan evidence superseded by a same-scope hint.
    const scopedWake=fanSuspendProof?.wake.fanGeneration??0;
    if(stamped&&!unknown&&current&&scopedFanProofMatches(current,'same-or-older'))forgetOlderFanEvidence(current,scopedWake);
    if(current)forgetOlderFanEvidence(current,fanCloseGeneration);
    const previous=snapshot&&scopedPowerView(snapshot);
    const sameAuthorityStamp=origin!=='direct-readback'&&stamped&&!unknown&&(!readbackFloor||coversReadback)&&
      current!.generation===previous?.generation&&serial===previous?.suspendSerial&&
      sequence===notificationSequence&&revision===publicationRevision;
    // A partial denial can retire the cached grant, but cannot establish a scope.
    const matchesCachedDenial=origin!=='direct-readback'&&!stamped&&!unknown&&!readbackFloor&&
      serial===undefined&&ordinal(previous?.suspendSerial)&&revision>=0&&sequence>=0&&
      current!.generation===previous?.generation&&sequence===notificationSequence&&revision===publicationRevision;
    const canWithdrawCachedGrant=sameAuthorityStamp||matchesCachedDenial;
    const withdrawsWrites=canWithdrawCachedGrant&&isSharedPowerLifecycleAdmitted(previous)&&
      !isSharedPowerLifecycleAdmitted(current);
    const withdrawsF5=canWithdrawCachedGrant&&raw.resumeReady===false&&hasF5(previous);
    // Native's explicit zero can withdraw an uncached Fan-only fact in a newer
    // publication of the same scope. A metadata update alone cannot do so.
    const withdrawsFanWake=origin!=='direct-readback'&&(stamped||matchesCachedDenial)&&!unknown&&raw.fanWakeGeneration===0&&
      (canWithdrawCachedGrant&&previous?.fanWakeGeneration!==undefined||
        scopedFanProofMatches(current,event?'same-or-newer':'same'));
    const withdrawsFanStartup=canWithdrawCachedGrant&&raw.fanStartupWakeGeneration===0&&
      previous?.fanStartupWakeGeneration!==undefined;
    const withdrawsEvidence=withdrawsWrites||withdrawsF5||withdrawsFanWake||withdrawsFanStartup;
    const withdrawsPublishedEvidence=event&&withdrawsEvidence;
    if(withdrawsPublishedEvidence){
      // Accept a new denial even when the same envelope repeats a grant that
      // already needs readback. Each grant has its own revocation state.
      if(directDenial?.writes)current!.hardwareWritesAllowed=false;
      if(directDenial?.f5)current!.resumeReady=false;
      if(directDenial?.fanWake)delete current!.fanWakeGeneration;
      if(directDenial?.fanStartup){delete current!.fanStartupWakeGeneration;delete current!.fanStartupWakeBoundary;}
    }
    const admitted=!unknown&&isSharedPowerLifecycleAdmitted(current);
    // A denial may carry Native's current counter but must not consume the
    // completion edge before consumers are allowed to resume in this scope.
    if(current&&(!admitted||!stamped||(readbackFloor&&!coversReadback)||
      (current.gameWakeRecoveryRevision===0&&current.gameWakeRecoveryRevokedThrough===undefined&&
        origin!=='event'&&gameRevisionAtStart!==(lastGameWake?.revision??0)))){
      delete current.gameWakeRecoveryRevision;
      delete current.gameWakeRecoveryRevokedThrough;
    }
    const advancesDenial=!!directDenial&&stamped&&(revision>directDenial.revision||sequence>directDenial.sequence||
      current!.generation>directDenial.generation||(serial??-1)>directDenial.suspendSerial);
    const restoresWrites=!!directDenial?.writes&&admitted;
    const restoresF5=!!directDenial?.f5&&!unknown&&hasF5(current);
    const restoresFanWake=!!directDenial?.fanWake&&!unknown&&current?.fanWakeGeneration!==undefined;
    const restoresFanStartup=!!directDenial?.fanStartup&&!unknown&&current?.fanStartupWakeGeneration!==undefined;
    // A queued publication can predate either Native gate closure without
    // changing its stamp. Only a subsequent shared read can confirm that stamp.
    if((restoresWrites||restoresF5||restoresFanWake||restoresFanStartup)&&(!stamped||(!advancesDenial&&origin!=='shared-read')||
       (readbackFloor&&!coversReadback))){
      // A pre-push read may still report the old denial. Coalesce duplicate
      // pushes until a read started for this hint settles or authority advances.
      if(event&&sameAuthorityStamp)requestRenewalRead();
      return 'stale';
    }
    // A hint only constrains recovery evidence. Older denials can still be
    // observed; an older Ready cannot settle demand or advance a watermark.
    if(admitted&&readbackFloor&&!coversReadback)return 'stale';
    if(directDenial&&!unknown&&(!readbackFloor||coversReadback)){
      if(advancesDenial){directDenial=null;renewalReadVersion=0;}
      else if(restoresWrites||restoresF5||restoresFanWake||restoresFanStartup){
        const writes=directDenial.writes&&!restoresWrites,f5=directDenial.f5&&!restoresF5;
        const fanWake=directDenial.fanWake&&!restoresFanWake;
        const fanStartup=directDenial.fanStartup&&!restoresFanStartup;
        directDenial=writes||f5||fanWake||fanStartup?{...directDenial,writes,f5,fanWake,fanStartup}:null;
      }
    }
    // Use the explicit receipt range, before any inherited serial, for recovery fields.
    if(current&&readbackFloor&&!coversReadback)current=withoutScopedAdmission(current);
    if(withdrawsEvidence){
      // Two projections can share a stamp across a withdrawal. A queued
      // copy of the old grant cannot distinguish itself from a renewed grant.
      ++denialRevision;
      directDenial={generation:current!.generation,suspendSerial:serial??previous!.suspendSerial!,sequence,revision,
        writes:withdrawsWrites||directDenial?.writes===true,
        f5:withdrawsF5||directDenial?.f5===true,fanWake:withdrawsFanWake||directDenial?.fanWake===true,
        fanStartup:withdrawsFanStartup||directDenial?.fanStartup===true};
      if(withdrawsFanWake)revokeScopedFanProof();
    }
    const settlesScopedRead=admitted&&coversReadback;
    if(settlesScopedRead)readbackFloor=null;
    authoritySeen ||= event||raw?.known!==undefined||revision>=0;
    orderedAuthoritySeen ||= stamped&&current?.known===true;
    if(envelopeAccepted&&revision>=0)publicationRevision=revision;
    if(envelopeAccepted&&sequence>=0)notificationSequence=sequence;
    if(unknown){
      revisionRetry=null;
      const pendingScope=readbackFloor??previous;
      const advancesUnknownScope=stamped&&pendingScope&&(!readbackFloor||coversReadback)&&
        (current!.generation>pendingScope.generation||serial!>(pendingScope.suspendSerial??-1));
      const lastKnown=current??snapshot;
      const denied=lastKnown?clearRecoveryAdmission({...lastKnown,known:false,inputReady:false,hardwareWritesAllowed:false,
        ...(envelopeAccepted&&revision>=0?{publicationRevision:revision}:{}),
        ...(envelopeAccepted&&sequence>=0?{observedNotificationSequence:sequence}:{})}):null;
      // An untagged Native UNKNOWN can revoke the cached stamp while its old
      // Ready is still queued. Only a current read or newer fact can restore it.
      const revokesCachedEvidence=raw?.known===false&&!!previous&&!!denied&&
        ordinal(denied.suspendSerial)&&ordinal(denied.publicationRevision)&&ordinal(denied.observedNotificationSequence)&&
        (isSharedPowerLifecycleAdmitted(previous)||hasF5(previous)||previous.fanWakeGeneration!==undefined||previous.fanStartupWakeGeneration!==undefined);
      if(revokesCachedEvidence){
        ++denialRevision;
        directDenial={generation:denied.generation,suspendSerial:denied.suspendSerial!,
          sequence:denied.observedNotificationSequence!,revision:denied.publicationRevision!,
          writes:isSharedPowerLifecycleAdmitted(previous)||directDenial?.writes===true,
          f5:hasF5(previous)||directDenial?.f5===true,
          fanWake:previous.fanWakeGeneration!==undefined||directDenial?.fanWake===true,
          fanStartup:previous.fanStartupWakeGeneration!==undefined||directDenial?.fanStartup===true};
      }
      if(directRead||event&&(!denied||!same(snapshot,denied)||suspendChanged||sequenceChanged))advanceObservation();
      reconcileDemand=true;
      // An explicit new ingress receipt also retires obsolete reads when Native
      // cannot yet name the current phase. A duplicate cannot reset its retry.
      let retired:AbortController|null=null;
      if(event&&(revokesCachedEvidence||raw?.known===false&&revision>=0&&(sequenceChanged||advancesUnknownScope))){
        retired=detachRead();retryStep=0;cancelRetry();queueRead();
      }
      try{if(denied)publish(denied);}finally{retired?.abort();}
      return 'unknown';
    }
    const changed=!same(snapshot,current!);
    const freshFact=!snapshot||snapshot.generation!==current!.generation||snapshot.phase!==current!.phase||
      (snapshot.known!==true&&current!.known===true)||(!isSharedPowerLifecycleAdmitted(snapshot)&&admitted);
    const pendingScope=readbackFloor??previous;
    const replacesPendingSuspend=origin!=='shared-read'&&!admitted&&previous&&
      (inFlight!==null||retryTimer!==null)&&pendingScope&&(!readbackFloor||coversReadback)&&
      current!.known===true&&sequence>=0&&ordinal(raw?.suspendSerial)&&
      (current!.generation>pendingScope.generation||raw.suspendSerial>(pendingScope.suspendSerial??-1));
    // Ingress can advance before the UI owner assigns its next suspend serial.
    const replacesPendingIngress=origin!=='shared-read'&&stamped&&current!.notificationPending===true&&
      sequenceChanged&&(inFlight!==null||retryTimer!==null)&&(!readbackFloor||coversReadback);
    // A stamped write denial can close admission without changing the Native scope.
    // Replace the pre-denial read, but leave existing backoff and duplicate denials alone.
    const replacesRevokedReadyRead=event&&stamped&&inFlight!==null&&isSharedPowerLifecycleAdmitted(previous)&&!admitted;
    const newerReadyCycle=!!previous&&(current!.generation>previous.generation||suspendChanged);
    const replacesPendingReady=origin!=='shared-read'&&admitted&&
      current!.known===true&&revision>=0&&sequence>=0&&ordinal(raw?.suspendSerial)&&
      ((inFlight!==null&&(!previous||!isSharedPowerLifecycleAdmitted(previous)||newerReadyCycle||sequenceChanged))||
        (retryTimer!==null&&newerReadyCycle));
    // A read started before a Fan withdrawal must not restore that offer,
    // even when the event leaves the ordinary power fields unchanged.
    const affectsReadyObservation=changed||suspendChanged||sequenceChanged;
    const affectsObservation=affectsReadyObservation||withdrawsFanWake||!sameFanEvidence(snapshot,current!);
    const metadataOnlyDirectReady=directRead&&stamped&&admitted&&!affectsObservation&&!settlesScopedRead&&!advancesDenial;
    // Preserve denial details, but a stamped denial below the active floor
    // cannot invalidate a read that covers that floor.
    const fencedOldDenial=stamped&&readbackFloor!==null&&!coversReadback&&!admitted;
    if((event&&affectsObservation&&!fencedOldDenial)||(directRead&&!metadataOnlyDirectReady))
      advanceObservation(event&&!affectsReadyObservation);
    // A same-scope metadata update cannot refund a failed-read backoff or
    // settle the shared confirmation. Keep the ordering metadata itself.
    if(admitted&&!metadataOnlyDirectReady&&(!event||freshFact||settlesScopedRead)){
      // A later one-shot confirmation does not move the ordinary read boundary.
      if(event||readVersion>=reconcileVersion){
        const retry=revisionRetry;
        revisionRetry=null;
        // An accepted older reply may race the publication. Retain one
        // read through the ordinary retry clock without fencing this Ready.
        reconcileDemand=origin==='shared-read'&&retry!==null&&readVersion>=retry.version&&
          completeStamp&&current!.generation===retry.scope[0]&&serial===retry.scope[1]&&
          sequence===retry.scope[2]&&revision<retry.revision;
      }
      if(event)followup=false;
      retryStep=0;cancelRetry();
    }else if(!admitted){revisionRetry=null;reconcileDemand=true;}
    if(withdrawsPublishedEvidence)reconcileDemand=true;
    let retired:AbortController|null=null;
    if(replacesPendingSuspend||replacesPendingIngress||replacesPendingReady||replacesRevokedReadyRead||withdrawsPublishedEvidence){
      // A new external boundary retires the old IPC wait before fanout. Ready
      // confirmations still need a shared read started for the current scope.
      retired=detachRead();
      retryStep=0;cancelRetry();
      queueRead(); // The microtask reads the latest scope after synchronous fanout.
    }
    const owner=epoch,version=observation;
    publish(current!,previous);
    retired?.abort();
    // A known transition still needs observation if its final Ready is lost.
    if(event&&owner===epoch&&version===observation&&needsRead()&&!queued){
      if(admitted)queueRead();else armRetry();
    }
    return 'known';
  }
  function cancelRetry() {
    ++retrySerial;
    if(retryTimer!==null)clock.clearTimeout(retryTimer);
    retryTimer=null;
    retryReadScope=null;
  }
  function armRetry(readScope:SharedPowerWriteScope|null=null) {
    if(!active()||!needsRead()||inFlight!==null||retryTimer!==null)return;
    const owner=epoch,serial=++retrySerial,delay=retryDelays[Math.min(retryStep++,retryDelays.length-1)];
    retryReadScope=readScope;
    retryTimer=clock.setTimeout(()=>{
      if(owner!==epoch||serial!==retrySerial||!active())return;
      retryTimer=null;retryReadScope=null;queueRead();
    },delay);
  }
  function detachRead() {
    const old=inFlight;
    inFlight=settledRead=null;followup=false;
    return old;
  }
  function retireRead() {
    detachRead()?.abort();
  }
  function requestRenewalRead() {
    // A transport failure retains renewal demand, but must not consume the
    // one expedited read allowed for this denial.
    const expedite=directDenial&&directDenial!==expeditedRenewal&&retryTimer!==null&&retryStep>=retryDelays.length;
    if(renewalReadVersion&&!expedite)return;
    if(!renewalReadVersion)renewalReadVersion=++requestVersion;
    if(expedite){
      expeditedRenewal=directDenial;
      retryStep=0;cancelRetry();
    }
    // A read started before this hint cannot confirm the renewal.
    const retired=detachRead();
    queueRead();
    retired?.abort();
  }
  function queueRead() {
    if(!active()||queued||retryTimer!==null)return;
    if(inFlight){followup=true;return;}
    queued=true;const owner=epoch;
    queueMicrotask(()=>{
      if(owner!==epoch||!active())return;
      queued=false;if(!needsRead())return;
      const attempt=new AbortController(),version=observation,readyVersion=readyObservation,requested=requestVersion;
      const gameRevisionAtStart=lastGameWake?.revision??0;
      const readScope=sharedPowerWriteScope(snapshot&&scopedPowerView(snapshot));
      inFlight=attempt;
      const ownsRead=()=>owner===epoch&&active()&&inFlight===attempt;
      count('readStarted');record('read','started',snapshot,requested);
      let readAccepted=false;
      // Capture the observation at the actual read start, not at queue time.
      let read:Promise<unknown>;
      try{read=Promise.resolve(deps.read(attempt.signal));}catch(error){read=Promise.reject(error);}
      void read.then(value=>{
        if(!ownsRead())return;
        settledRead=attempt;
        if(version!==observation){record('read','superseded',value,requested);if(needsRead())followup=true;return;}
        const prior=snapshot;
        const outcome=acceptAuthority(value,'shared-read',requested,gameRevisionAtStart);
        if(!ownsRead())return;
        count(outcome==='known'?'readKnown':outcome==='unknown'?'readUnknown':'readStale');record('read',outcome,value,requested);
        readAccepted=outcome==='known';
        if(readAccepted&&(!directDenial||requested>=renewalReadVersion))renewalReadVersion=0;
        // Fan-only updates do not invalidate a read's public Ready authority.
        if(readAccepted&&readyVersion===readyObservation&&isSharedPowerLifecycleAdmitted(snapshot)){
          for(const [listener,minimum] of [...confirmations]){
            if(!ownsRead()||readyVersion!==readyObservation||!isSharedPowerLifecycleAdmitted(snapshot))break;
            if(minimum>requested||!confirmations.delete(listener))continue;
            count('confirmationDelivered');record('confirmation','confirmed',snapshot,requested);
            notify(listener,snapshot!);
          }
          // Ordinary publication already delivered a changed fact or scope.
          // Only an accepted same-scope read can wake a retained recheck here.
          const checked=snapshot;
          if(checked&&same(prior,checked)&&prior?.observedNotificationSequence===checked.observedNotificationSequence&&
            prior?.suspendSerial===checked.suspendSerial){
            for(const [subscription,listener] of [...readyRecheckListeners]){
              // Same-scope Fan metadata invalidates older IPC replies without
              // revoking the Ready check already confirmed for other consumers.
              const current=snapshot;
              if(!ownsRead()||readyVersion!==readyObservation||!current||!same(checked,current)||
                checked.observedNotificationSequence!==current.observedNotificationSequence||checked.suspendSerial!==current.suspendSerial)break;
              if(listeners.has(subscription))notify(listener,current);
            }
          }
        }
      }).catch(()=>{if(ownsRead()){count('readFailed');record('read','failed',snapshot,requested);}
        /* Retain known facts; retry only this outstanding read demand. */}).finally(()=>{
        if(!ownsRead())return;
        inFlight=settledRead=null;
        const again=followup;followup=false;
        if(!needsRead())return;
        if(again&&readAccepted&&isSharedPowerLifecycleAdmitted(snapshot))queueRead();
        else armRetry(readScope);
      });
    });
  }
  function requestSharedPowerLifecycleReconcile(_reason:string):void {
    if(!active())return;
    reconcileVersion=++requestVersion;reconcileDemand=true;
    // Ordinary demand must preserve the one retry that already owns a delay.
    if(retryTimer===null)queueRead();
  }
  // An existing direct power.lifecycle read may see an ingress edge before
  // the broadcast. Fold its ordered receipt into this same authority.
  function beginSharedPowerLifecycleReadback({confirmReady=false}:{confirmReady?:boolean}={}) {
    const owner=epoch,requested=requestVersion,startedAtObservation=observation,denialAtStart=directDenial;
    const denialRevisionAtStart=denialRevision;
    const fanProofAtStart=fanSuspendProof;
    const admissionAtStart=admissionRevision,gameRevisionAtStart=lastGameWake?.revision??0;
    return (value:unknown):void=>{
      if(owner!==epoch||!active())return;
      const current=decode(value);
      if(!current||current.known===undefined||current.publicationRevision===undefined||
         current.suspendSerial===undefined||current.observedNotificationSequence===undefined||!coversReadbackFloor(current))return;
      if(current.publicationRevision<publicationRevision||current.observedNotificationSequence<notificationSequence||
         current.generation<(snapshot?.generation??0)||current.suspendSerial<(snapshot?.suspendSerial??-1))return;
      const sameStamp=!!snapshot&&current.generation===snapshot.generation&&current.suspendSerial===snapshot.suspendSerial&&
        current.observedNotificationSequence===notificationSequence&&current.publicationRevision===publicationRevision;
      // Shared reads can withdraw and restore the same stamp without advancing
      // observation. The revision still changes when both denial pointers are null.
      const sameReadScope=sameStamp&&startedAtObservation===observation&&
        denialRevisionAtStart===denialRevision&&denialAtStart===directDenial;
      const closesWrites=sameReadScope&&isSharedPowerLifecycleAdmitted(snapshot)&&!isSharedPowerLifecycleAdmitted(current);
      const closesF5=sameReadScope&&hasF5(snapshot)&&
        (current.resumeReady===false||current.known===false||current.notificationPending===true);
      const closesFanWake=sameReadScope&&(snapshot?.fanWakeGeneration!==undefined||
        fanProofAtStart===fanSuspendProof&&scopedFanProofMatches(current))&&
        (value as Partial<SharedPowerLifecycleSnapshot>).fanWakeGeneration===0;
      // A cold offer can expire or be canceled without changing the public stamp.
      const closesFanStartup=sameReadScope&&snapshot?.fanStartupWakeGeneration!==undefined&&
        (value as Partial<SharedPowerLifecycleSnapshot>).fanStartupWakeGeneration===0;
      if(sameStamp&&!closesWrites&&!closesF5&&!closesFanWake&&!closesFanStartup){
        // Native can finish game recovery without a new power publication. A
        // same-scope receipt may advance that fact, but cannot renew admission.
        const gameRevision=current.gameWakeRecoveryRevision;
        const revokedThrough=current.gameWakeRecoveryRevokedThrough;
        const lastRevision=lastGameWake?.revision??0;
        const withdraws=gameRevision===0&&sameReadScope&&
          (revokedThrough===undefined?gameRevisionAtStart===lastRevision:revokedThrough>=lastRevision);
        const advances=gameRevision!==undefined&&gameRevision>(snapshot?.gameWakeRecoveryRevision??0);
        if(snapshot&&admissionAtStart===admissionRevision&&(withdraws||advances)&&
          isSharedPowerLifecycleAdmitted(scopedPowerView(snapshot))&&isSharedPowerLifecycleAdmitted(current))
          publish({...snapshot,gameWakeRecoveryRevision:gameRevision,gameWakeRecoveryRevokedThrough:revokedThrough});
        return;
      }
      if(confirmReady&&isSharedPowerLifecycleAdmitted(current)&&!closesF5&&!closesFanWake&&!closesFanStartup){
        // A preflight may revoke the previous scope, but only the common read
        // or an authoritative event can admit the replacement.
        if(current.known!==true||!snapshot)return;
        const fence=advanceReadbackFloor(current.generation,current.suspendSerial,current.observedNotificationSequence);
        if(fence){
          try{
            if(publishScopedFence(fence.before)){
              const blockedRecovery=fence.before&&!isSharedPowerLifecycleAdmitted(fence.before);
              hintOnce(`direct-ready:scope:${current.generation}:${current.suspendSerial}:${current.observedNotificationSequence}`,
                blockedRecovery?'replace-saturated':'observe');
            }
          }finally{fence.retired?.abort();}
        }else if(current.generation===snapshot.generation&&current.suspendSerial===snapshot.suspendSerial&&
          current.observedNotificationSequence===notificationSequence&&current.publicationRevision>publicationRevision){
          // Recover a missed publication without retiring a read of this scope.
          const key=`direct-ready:revision:${current.generation}:${current.suspendSerial}:${notificationSequence}:${current.publicationRevision}`;
          // A completed read may still have returned the older revision.
          if(!reconcileDemand)hints.delete(key);
          if(!hints.has(key)){
            if(!revisionRetry||current.publicationRevision>=revisionRetry.revision)
              revisionRetry={scope:[current.generation,current.suspendSerial,notificationSequence],
                revision:current.publicationRevision,version:requestVersion+1};
            hintOnce(key,'passive');
          }
        }
        return;
      }
      let retired:AbortController|null=null;
      let newDenial:DirectDenial|null=null;
      let receipt=value;
      // A direct denial can retire work, but cannot advance the recovery
      // revision. A later confirmed Ready must still be able to deliver it.
      if(!isSharedPowerLifecycleAdmitted(current)){
        delete current.gameWakeRecoveryRevision;
        receipt=current;
      }
      if(closesWrites||closesF5||closesFanWake||closesFanStartup){
        ++denialRevision;
        newDenial=directDenial={generation:current.generation,suspendSerial:current.suspendSerial,
          sequence:current.observedNotificationSequence,revision:current.publicationRevision,
          writes:closesWrites||directDenial?.writes===true,f5:closesF5||directDenial?.f5===true,
          fanWake:closesFanWake||directDenial?.fanWake===true,
          fanStartup:closesFanStartup||directDenial?.fanStartup===true};
        // Use the new denial even if the response also carried the other gate's
        // old permission. Let the shared read establish when that gate reopens.
        const retainsClosedWrites=!!snapshot&&!isSharedPowerLifecycleAdmitted(snapshot)&&isSharedPowerLifecycleAdmitted(current);
        // A same-stamp offer withdrawal alone attests to no other recovery edge.
        const denialReceipt=(closesFanWake||closesFanStartup)&&!closesWrites&&!closesF5&&current.known===true?snapshot!:current;
        receipt={...denialReceipt,...(retainsClosedWrites?{phase:snapshot!.phase,gamepadUiRestart:false,gameWakeRecoveryRevision:undefined}:{}),
          ...(newDenial.writes||retainsClosedWrites?{hardwareWritesAllowed:false}:{}),...(newDenial.f5?{resumeReady:false}:{}),
          ...(newDenial.fanWake?{fanWakeGeneration:0}:{}),
          ...(newDenial.fanStartup?{fanStartupWakeGeneration:0,fanStartupWakeBoundary:''}:{})};
        if(closesFanWake)revokeScopedFanProof();
        retired=detachRead();
        retryStep=0;cancelRetry();
      }
      const outcome=acceptAuthority(receipt,'direct-readback',requested,gameRevisionAtStart);
      retired?.abort();
      if(owner!==epoch||!active())return;
      record('direct-readback',outcome,value,requested);
      if(newDenial&&directDenial===newDenial)reconcileDemand=true;
      if(needsRead()&&!queued){if((newDenial||isSharedPowerLifecycleAdmitted(snapshot))&&retryTimer===null)queueRead();else armRetry();}
    };
  }
  // One-shot confirmation from a read started after this request, never cache
  // replay or an event. The caller retains its ordinary source subscription.
  function requestSharedPowerLifecycleReadyConfirmation(listener:Listener):()=>void {
    if(!active())return()=>{};
    const subscription:Listener=state=>listener(state);
    confirmations.set(subscription,++requestVersion);
    const current=retryReadScope&&sharedPowerWriteScope(snapshot&&scopedPowerView(snapshot));
    // A new demand can leave an older Ready receipt's backoff once. Events
    // alone and confirmations for the same receipt retain the shared delay.
    if(current&&retryReadScope&&current[0]===retryReadScope[0]&&current[1]===retryReadScope[1]&&current[2]>retryReadScope[2]){
      retryStep=0;cancelRetry();
    }
    if(retryTimer===null)queueRead();
    return()=>{
      if(!confirmations.delete(subscription)||needsRead())return;
      retryStep=0;cancelRetry();
      // No pending demand owns the transport, but its returned fact may
      // still be reaching other subscribers through synchronous fanout.
      if(!settledRead||inFlight!==settledRead)retireRead();
    };
  }
  function hintOnce(key:string,mode:'observe'|'replace'|'passive'|'replace-saturated'='observe') {
    if(hints.has(key))return;
    if(hints.size>=32)hints.delete(hints.values().next().value!);
    hints.add(key);
    if(mode!=='passive')advanceObservation();
    const retired=mode==='replace'||mode==='replace-saturated'?detachRead():null;
    if(mode==='replace-saturated'&&retryTimer!==null&&retryStep>=retryDelays.length){
      retryStep=0;cancelRetry();
    }
    requestSharedPowerLifecycleReconcile(key);
    retired?.abort();
  }
  const scopedF5HintKey=(generation:number,suspendSerial:number,sequence:number)=>
    `power.resume-ready:scope:${generation}:${suspendSerial}:${sequence}`;
  const matchesScopedF5Denial=(generation:number,suspendSerial:number,sequence:number)=>
    directDenial?.f5===true&&generation===directDenial.generation&&
    suspendSerial===directDenial.suspendSerial&&sequence===directDenial.sequence;
  function readbackScopeCurrent(generation:number,suspendSerial:number,sequence:number):boolean {
    return generation>=Math.max(snapshot?.generation??0,readbackFloor?.generation??0)&&
      suspendSerial>=Math.max(snapshot?.suspendSerial??0,readbackFloor?.suspendSerial??0)&&
      sequence>=Math.max(notificationSequence,readbackFloor?.notificationSequence??-1);
  }
  function advanceReadbackFloor(generation:number,suspendSerial:number,sequence:number,legacyReady?:true) {
    const advancesFloor=!readbackFloor||generation>readbackFloor.generation||
      suspendSerial>readbackFloor.suspendSerial||sequence>readbackFloor.notificationSequence;
    if(!advancesFloor||snapshot&&generation<=snapshot.generation&&
      suspendSerial<=(snapshot.suspendSerial??-1)&&sequence<=notificationSequence)return null;
    const beforeFence=snapshot&&scopedPowerView(snapshot);
    const previousScope=readbackFloor??snapshot;
    const replacesSuspend=previousScope!==null&&(generation>previousScope.generation||suspendSerial>(previousScope.suspendSerial??0));
    const continuesFencedReady=readbackFloor?.fencedReady===true&&snapshot?.known===true&&
      snapshot.phase==='ready'&&snapshot.scopeReadbackPending===true;
    const replacesReadyRead=readbackFloor!==null&&continuesFencedReady&&
      retryTimer!==null&&retryStep>=retryDelays.length&&sequence>readbackFloor.notificationSequence;
    readbackFloor={generation,suspendSerial,notificationSequence:sequence,legacyReady,
      fencedReady:isSharedPowerLifecycleAdmitted(beforeFence)||(continuesFencedReady&&!replacesSuspend)};
    // Preserve short coalescing delays. A newer receipt need not wait out a
    // saturated backoff from the preceding fenced Ready scope.
    if(replacesSuspend||replacesReadyRead){retryStep=0;cancelRetry();}
    // Publish the fence and register read demand before abort listeners can reenter.
    return {before:beforeFence,retired:detachRead()};
  }
  function publishScopedFence(beforeFence:SharedPowerLifecycleSnapshot|null):boolean {
    const fenced=beforeFence&&scopedPowerView(beforeFence);
    if(!fenced||fenced===beforeFence)return true;
    const floor=readbackFloor,owner=epoch;
    publish(fenced,beforeFence);
    return active()&&owner===epoch&&floor===readbackFloor;
  }
  function advanceLegacyReadyGeneration(generation:number):boolean {
    if(readbackFloor?.legacyReady&&generation===readbackFloor.generation)return true;
    const currentGeneration=Math.max(snapshot?.generation??0,readbackFloor?.generation??0);
    if(!authoritySeen||currentGeneration===0||generation<=currentGeneration)return false;
    // The hint advances only the generation bound; retain the last known
    // lower bounds for the missing suspend and notification fields.
    const fence=advanceReadbackFloor(generation,
      Math.max(snapshot?.suspendSerial??0,readbackFloor?.suspendSerial??0),
      Math.max(notificationSequence,readbackFloor?.notificationSequence??-1),true);
    if(!fence)return false;
    try{
      if(publishScopedFence(fence.before))requestSharedPowerLifecycleReconcile('ready-generation');
    }finally{fence.retired?.abort();}
    return true;
  }
  function observe(name:string,phase:SharedPowerLifecycleSnapshot['phase'],value:unknown,readbackOnly=false) {
    if(!active())return;
    record('compatibility-event','hint',value);
    const raw=value&&typeof value==='object'?value as {readbackScope?:{suspendSerial?:unknown;notificationSequence?:unknown}}:null;
    const state=decode(raw?{...raw,phase}:null);
    // An unscoped Ready cannot replace the read that may confirm the current scope.
    const coveringLegacyReady=()=>name==='power.resumed'&&inFlight!==null&&authoritySeen&&
      (!state||state.generation===(readbackFloor??snapshot)?.generation);
    if(!state){if(!readbackOnly)hintOnce(name+':untagged',coveringLegacyReady()?'passive':'observe');return;}
    const scope=raw?.readbackScope;
    if(phase==='ready'&&(!ordinal(scope?.suspendSerial)||!ordinal(scope?.notificationSequence))&&
      advanceLegacyReadyGeneration(state.generation))return;
    let retired:AbortController|null=null;
    try{
      if(ordinal(scope?.suspendSerial)&&ordinal(scope?.notificationSequence)){
        if(!readbackScopeCurrent(state.generation,scope.suspendSerial,scope.notificationSequence))return;
        const kind=name==='consumer-scope'?name:phase==='ready'?'power.resumed':'power.pending';
        const readyAlias=name==='power.ready'||name==='power.resumed';
        const key=`${kind}:scope:${state.generation}:${scope.suspendSerial}:${scope.notificationSequence}`;
        const fence=advanceReadbackFloor(state.generation,scope.suspendSerial,scope.notificationSequence);
        retired=fence?.retired??null;
        const coversPendingFloor=readbackFloor?.generation===state.generation&&
          readbackFloor.suspendSerial===scope.suspendSerial&&readbackFloor.notificationSequence===scope.notificationSequence;
        const matchesBlockedSnapshot=snapshot?.generation===state.generation&&
          snapshot.suspendSerial===scope.suspendSerial&&scope.notificationSequence===notificationSequence&&
          !isSharedPowerLifecycleAdmitted(scopedPowerView(snapshot));
        if(!fence&&readyAlias&&(hints.has(scopedF5HintKey(state.generation,scope.suspendSerial,scope.notificationSequence))||
          (renewalReadVersion!==0&&matchesScopedF5Denial(state.generation,scope.suspendSerial,scope.notificationSequence))))return;
        if(!fence&&readyAlias&&(coversPendingFloor||matchesBlockedSnapshot)){
          // Either alias can be the sole Ready hint after a pre-wake read stalled.
          hintOnce(key,'replace-saturated');return;
        }
        // Scope identifies read demand only. Keep the existing immediate denial
        // for a new non-Ready phase, and never publish a stamped Ready hint.
        if(!fence&&(readbackOnly||hints.has(key)))return;
        // A delayed compatibility alias adds no evidence to a read of the admitted scope.
        if(!fence&&inFlight&&snapshot&&isSharedPowerLifecycleAdmitted(scopedPowerView(snapshot))&&
          state.generation===snapshot.generation&&scope.suspendSerial===snapshot.suspendSerial&&scope.notificationSequence===notificationSequence)return;
        if(readbackOnly||phase==='ready'||state.generation<=committedGeneration||
          (snapshot?.generation===state.generation&&snapshot.phase===phase)){
          if(!publishScopedFence(fence?.before??null))return;
          // Expedite a blocked recovery, without refunding an admitted scope's retry.
          const blockedRecovery=fence!==null&&!isSharedPowerLifecycleAdmitted(fence.before);
          hintOnce(key,(readyAlias||readbackOnly)&&blockedRecovery?'replace-saturated':'observe');return;
        }
      }
      if(phase!=='ready'&&(!ordinal(scope?.suspendSerial)||!ordinal(scope?.notificationSequence))&&
        readbackFloor?.legacyReady&&state.generation===readbackFloor.generation){
        if(state.publicationRevision!==undefined&&state.publicationRevision<publicationRevision)return;
        // The gate is already closed. Restart a pre-hint read once without
        // publishing an unscoped phase or letting the compatibility twins restart it again.
        if(!readbackFloor.legacyPending){
          readbackFloor.legacyPending=true;
          hintOnce(`power.pending:generation:${state.generation}`,'replace-saturated');
        }
        return;
      }
      if(readbackOnly)return;
      delete state.fanWakeGeneration;
      delete state.fanStartupWakeGeneration;
      delete state.fanStartupWakeBoundary;
      // Raw phase hints cannot advance or discard the observed suspend scope.
      delete state.suspendSerial;
      if(snapshot?.suspendSerial!==undefined)state.suspendSerial=snapshot.suspendSerial;
      // A compatibility envelope cannot attest to the Native F5 receipt.
      delete state.resumeReady;
      delete state.gamepadUiRestart;
      delete state.gameWakeRecoveryRevision;
      delete state.gameWakeRecoveryRevokedThrough;
      // An obsolete hint cannot invalidate an in-flight read for the current scope.
      if(state.publicationRevision!==undefined&&state.publicationRevision<publicationRevision||
        state.generation<Math.max(snapshot?.generation??0,readbackFloor?.generation??0))return;
      // Same-generation legacy denials can still signal a merged suspend.
      if(phase!=='ready'&&state.generation<=committedGeneration){
        hintOnce(name+':stale:'+state.generation);return;
      }
      // Once the current-fact protocol is seen, an old Ready notification cannot
      // grant permission over an unknown or newer native observation.
      if(authoritySeen&&phase==='ready'){
        hintOnce(name+':compat:'+state.generation,coveringLegacyReady()?'passive':'observe');return;
      }
      if(snapshot&&state.generation===snapshot.generation&&state.phase===snapshot.phase)return;
      // A covering Ready can arrive synchronously during fanout and settle this demand.
      advanceObservation();requestSharedPowerLifecycleReconcile(name);
      publish(authoritySeen?{...state,known:false}:state);
    }finally{retired?.abort();}
  }
  function start() {
    started=true;const owner=epoch;
    stops.push(deps.listen('power.lifecycleChanged',value=>{
      if(owner!==epoch||!active())return;
      if((value as {fanWakeOnly?:boolean}|null)?.fanWakeOnly===true){
        const fan=decode(value);
        if(fan?.known!==true||!fan.fanWakeGeneration||fan.fanWakeGeneration<fanCloseGeneration||fan.notificationPending!==false||
          !ordinal(fan.suspendSerial)||
          !ordinal(fan.publicationRevision)||fan.publicationRevision<publicationRevision||
          !ordinal(fan.observedNotificationSequence)||fan.observedNotificationSequence<notificationSequence||
          (snapshot&&fan.generation<snapshot.generation))return;
        if(!coversReadbackFloor(fan)||fan.suspendSerial<(snapshot?.suspendSerial??-1))return;
        const publishedWake=snapshot?.fanWakeGeneration??0;
        if(fan.fanWakeGeneration<publishedWake&&isSharedFanSuspendSuperseded(publishedWake))return;
        if(directDenial?.fanWake&&fan.generation===directDenial.generation&&fan.suspendSerial===directDenial.suspendSerial&&
           fan.observedNotificationSequence===directDenial.sequence&&fan.publicationRevision===directDenial.revision){
          requestRenewalRead();return;
        }
        // A queued retry of the same fact cannot outvote a public denial.
        if(snapshot&&(snapshot.known===false||snapshot.notificationPending===true)&&
          fan.generation===snapshot.generation&&fan.suspendSerial===snapshot.suspendSerial&&
          fan.observedNotificationSequence===notificationSequence&&fan.publicationRevision===publicationRevision)return;
        // Fan rechecks its own gate. Do not hand this retry out as a public grant.
        fan.hardwareWritesAllowed=false;
        fan.inputReady=false;
        fan.resumeReady=false;
        fan.gamepadUiRestart=false;
        delete fan.gameWakeRecoveryRevision;
        delete fan.gameWakeRecoveryRevokedThrough;
        const scope={generation:fan.generation,suspendSerial:fan.suspendSerial,sequence:fan.observedNotificationSequence,
          revision:fan.publicationRevision,fanGeneration:fan.fanWakeGeneration};
        const previous=latestFanOnlyWake;
        if(previous&&(scope.generation<previous.generation||scope.suspendSerial<previous.suspendSerial||scope.sequence<previous.sequence||
          scope.revision<previous.revision||scope.fanGeneration<previous.fanGeneration))return;
        const sameWake=previous&&scope.generation===previous.generation&&scope.suspendSerial===previous.suspendSerial&&
          scope.sequence===previous.sequence&&scope.revision===previous.revision&&scope.fanGeneration===previous.fanGeneration;
        // Keep asynchronous retries of the same fact; coalesce only nested duplicates.
        if(sameWake&&dispatchingFanOnlyWake===previous)return;
        const fence=advanceReadbackFloor(scope.generation,scope.suspendSerial,scope.sequence);
        if(fence){
          try{
            if(!publishScopedFence(fence.before))return;
            if(!isSharedPowerLifecycleAdmitted(fence.before)&&
              retryTimer!==null&&retryStep>=retryDelays.length){
              retryStep=0;cancelRetry();
            }
            requestSharedPowerLifecycleReconcile('fan-wake-scope');
          }finally{fence.retired?.abort();}
        }else if(!sameWake&&snapshot&&!isSharedPowerLifecycleAdmitted(scopedPowerView(snapshot))&&
          !inFlight&&retryTimer!==null&&retryStep>=retryDelays.length){
          // A scoped Fan retry may be the only wake hint after the boundary was recorded.
          hintOnce(`fan-wake-scope:${scope.generation}:${scope.suspendSerial}:${scope.sequence}`,'replace-saturated');
        }
        // Scope publication can synchronously deliver a newer Fan Close.
        if(owner!==epoch||!active()||latestFanOnlyWake!==previous||scope.fanGeneration<fanCloseGeneration||
          !readbackScopeCurrent(scope.generation,scope.suspendSerial,scope.sequence)||scope.revision<publicationRevision)return;
        forgetOlderFanEvidence(fan,fanCloseGeneration);
        const wake=latestFanOnlyWake=sameWake?previous:scope;
        // A scoped hint can retire older Fan evidence without becoming cached authority.
        if(snapshot?.generation===wake.generation&&snapshot.suspendSerial===wake.suspendSerial&&
          snapshot.observedNotificationSequence===wake.sequence&&ordinal(snapshot.publicationRevision)&&snapshot.publicationRevision<=wake.revision){
          const current={...snapshot};
          if(forgetOlderFanEvidence(current,wake.fanGeneration)){snapshot=current;++fanEvidenceSerial;}
        }
        const delivery=deliverySerial,fanEvidence=fanEvidenceSerial;
        fanSuspendProof={wake,delivery,evidence:fanEvidence};
        const dispatching=dispatchingFanOnlyWake;
        dispatchingFanOnlyWake=wake;
        try{
          for(const listener of [...fanWakeListeners]){
            // Either a new public observation or a newer Fan-only hint can supersede this fanout.
            if(owner!==epoch||delivery!==deliverySerial||fanEvidence!==fanEvidenceSerial||latestFanOnlyWake!==wake||!active())break;
            if(scope.fanGeneration<fanCloseGeneration||!coversReadbackFloor(fan)||scope.sequence<notificationSequence||scope.suspendSerial<(snapshot?.suspendSerial??-1))break;
            if(fanWakeListeners.has(listener))notify(listener,fan);
          }
        }finally{
          if(owner===epoch)dispatchingFanOnlyWake=dispatching;
        }
        return;
      }
      count('authorityEvents');const outcome=acceptAuthority(value,'event');record('authority-event',outcome,value);
      if(outcome==='unknown'&&owner===epoch&&active()&&(!snapshot||snapshot.known===false))
        hintOnce('native-current-unknown:'+snapshot?.generation+':'+snapshot?.phase);
    }));
    for(const [name,phase] of [['power.suspending','suspending'],['power.resuming','resuming'],['power.resumed','ready']] as const){
      stops.push(deps.listen(name,value=>{if(owner===epoch&&active())observe(name,phase,value);}));
    }
    // Native emits these copies separately; either may be the sole delivery.
    for(const [name,phase] of [['power.pending','suspending'],['power.ready','ready']] as const){
      stops.push(deps.listen(name,value=>{if(owner===epoch&&active())observe(name,phase,value,true);}));
    }
    stops.push(deps.listen('power.resume-ready',value=>{
      if(owner!==epoch||!active())return;
      const raw=value as {generation?:unknown;readbackScope?:{suspendSerial?:unknown;notificationSequence?:unknown}}|null;
      const generation=raw?.generation;
      if(ordinal(generation)&&generation>0){
        const scope=raw?.readbackScope;
        const alreadyReady=()=>snapshot?.generation===generation&&
          (snapshot.phase==='ready'||snapshot.phase==='resuming')&&hasF5(scopedPowerView(snapshot));
        if(ordinal(scope?.suspendSerial)&&ordinal(scope?.notificationSequence)){
          if(!readbackScopeCurrent(generation,scope.suspendSerial,scope.notificationSequence))return;
          if(matchesScopedF5Denial(generation,scope.suspendSerial,scope.notificationSequence)){
            requestRenewalRead();return;
          }
          const fence=advanceReadbackFloor(generation,scope.suspendSerial,scope.notificationSequence);
          try{
            if(fence&&!publishScopedFence(fence.before))return;
            if(!alreadyReady())hintOnce(scopedF5HintKey(generation,scope.suspendSerial,scope.notificationSequence),'replace-saturated');
          }finally{fence?.retired?.abort();}
          return;
        }
        if(generation<Math.max(snapshot?.generation??0,readbackFloor?.generation??0)||alreadyReady())return;
        // The existing scoped demand already covers an unscoped duplicate.
        if(readbackFloor?.generation===generation&&needsRead())return;
        // Unscoped F5 may be delayed or future-tagged. It can request a read,
        // but cannot fence current Native authority or retire a covering read.
        hintOnce('power.resume-ready:'+generation,'passive');
      }else hintOnce('power.resume-ready:untagged','passive');
    }));
    stops.push(deps.listen('fan.resume-ready',value=>{
      if(owner!==epoch||!active()||!fanWakeListeners.size)return;
      const generation=(value as {generation?:unknown}|null)?.generation;
      if(!ordinal(generation)||generation===0||generation<Math.max(fanCloseGeneration,snapshot?.generation??0,readbackFloor?.generation??0))return;
      const current=snapshot&&scopedPowerView(snapshot),fan=latestFanOnlyWake;
      if(current?.known===true&&current.notificationPending!==true&&
        (current.fanWakeGeneration??0)>=generation)return;
      if(fan&&fan.fanGeneration>=generation&&fan.revision>=publicationRevision&&fan.sequence>=notificationSequence&&
        fan.generation>=Math.max(snapshot?.generation??0,readbackFloor?.generation??0)&&
        fan.suspendSerial>=Math.max(snapshot?.suspendSerial??-1,readbackFloor?.suspendSerial??-1)&&
        fan.sequence>=(readbackFloor?.notificationSequence??-1)&&fanSuspendProof?.evidence===fanEvidenceSerial&&
        fanSuspendProof.delivery===deliverySerial)return;
      // A Fan-only hint can request a follow-up without invalidating a public Ready read.
      hintOnce(`fan.resume-ready:${generation}:${snapshot?.suspendSerial}:${notificationSequence}`,'passive');
    }));
    stops.push(deps.listen('fan.suspending',value=>{
      if(owner!==epoch||!active())return;
      const raw=value as Partial<FanSuspendNotice>|null;
      const generation=raw?.generation;
      if(raw?.scope!=='fan-only'||!ordinal(generation)||generation===0||
        ('resumeCatchup' in raw&&typeof raw.resumeCatchup!=='boolean'))return;
      const current=()=>{
        const scopedWake=fanSuspendProof?.wake.fanGeneration??0;
        const publishedWake=snapshot?.fanWakeGeneration??0;
        return generation>=Math.max(fanCloseGeneration,snapshot?.generation??0,readbackFloor?.generation??0)&&
          !isSharedFanSuspendSuperseded(generation)&&
          !(publishedWake>generation&&isSharedFanSuspendSuperseded(publishedWake))&&
          !(scopedWake>generation&&isSharedFanSuspendSuperseded(scopedWake));
      };
      if(!current())return;
      if(generation>fanCloseGeneration){
        fanCloseGeneration=generation;fanCloseKinds=0;
        // A retired Fan hint must not order retries for a newer Fan cycle.
        if(latestFanOnlyWake&&latestFanOnlyWake.fanGeneration<generation)latestFanOnlyWake=null;
        if((fanSuspendProof?.wake.fanGeneration??generation)<generation)revokeScopedFanProof();
        if(snapshot){
          const current={...snapshot};
          if(forgetOlderFanEvidence(current,generation)){snapshot=current;++fanEvidenceSerial;}
        }
      }
      const resumeCatchup=raw.resumeCatchup===true,kind=resumeCatchup?2:1;
      if(fanCloseKinds&kind)return;
      fanCloseKinds|=kind;
      for(const [subscription,listener] of [...fanSuspendListeners]){
        if(owner!==epoch||!active()||!current())break;
        if(fanSuspendListeners.get(subscription)!==listener)continue;
        try{listener({generation,scope:'fan-only',resumeCatchup});}catch{/* Continue delivering the current Close. */}
      }
    }));
    for(const name of ['window.shown','window.restored','window.maximized','window.summoned','window.focus',
      'webview.recovering','gameMedia.resume-ready']){
      stops.push(deps.listen(name,value=>{
        if(owner!==epoch||!active())return;
        if(name==='webview.recovering'){
          const generation=(value as {generation?:unknown}|null)?.generation;
          const tagged=ordinal(generation)&&generation>0;
          if(tagged){
            if(generation<=webViewRecoveryGeneration)return;
            webViewRecoveryGeneration=generation;
            // A new renderer recovery must not inherit the old IPC backoff.
            retryStep=0;cancelRetry();
          }else if(webViewRecoveryGeneration>0)return;
          // The old renderer's read cannot confirm this recovery. Free the
          // shared slot even if the old IPC never returns to this document.
          advanceObservation();
          retireRead();
          if(owner!==epoch||!active()||(tagged&&generation!==webViewRecoveryGeneration))return;
        }else if(name==='gameMedia.resume-ready'){
          const raw=value as {generation?:unknown;readbackScope?:{suspendSerial?:unknown;notificationSequence?:unknown}}|null;
          const generation=raw?.generation,scope=raw?.readbackScope;
          const tagged=ordinal(generation)&&generation>0;
          if(tagged&&generation<Math.max(snapshot?.generation??0,readbackFloor?.generation??0))return;
          if(!tagged||!ordinal(scope?.suspendSerial)||!ordinal(scope?.notificationSequence)){
            // Legacy hints can request a read but cannot identify a read to retire.
            if(!inFlight)hintOnce(`${name}:legacy:${tagged?generation:0}:${snapshot?.suspendSerial}:${notificationSequence}:${publicationRevision}`,'passive');
            return;
          }
          if(!readbackScopeCurrent(generation,scope.suspendSerial,scope.notificationSequence))return;
          const key=`${name}:scope:${generation}:${scope.suspendSerial}:${scope.notificationSequence}`;
          const fence=advanceReadbackFloor(generation,scope.suspendSerial,scope.notificationSequence);
          try{
            if(publishScopedFence(fence?.before??null))hintOnce(key,'replace-saturated');
          }finally{fence?.retired?.abort();}
          return;
        }
        requestSharedPowerLifecycleReconcile(name);
      }));
    }
    requestSharedPowerLifecycleReconcile('subscribe');
  }
  function stop() {
    started=false;++epoch;advanceObservation();cancelRetry();
    // Equal Native Ready receipts cannot renew operations from a retired renderer lifetime.
    ++admissionRevision;
    const retired=detachRead(),releases=stops.splice(0);
    webViewRecoveryGeneration=0;
    snapshot=null;lastGameWake=undefined;readbackFloor=directDenial=null;committedGeneration=0;publicationRevision=-1;notificationSequence=-1;authoritySeen=orderedAuthoritySeen=false;requestVersion=reconcileVersion=0;hints.clear();retryStep=0;
    latestFanOnlyWake=dispatchingFanOnlyWake=null;
    fanSuspendProof=null;
    fanCloseGeneration=fanCloseKinds=0;
    confirmations.clear();queued=reconcileDemand=false;renewalReadVersion=0;revisionRetry=null;expeditedRenewal=null;
    record('lifetime','stopped');
    // Cleanup can synchronously start a new lifetime. Only retire the captured resources.
    for(const release of releases){try{release();}catch{/* Release every listener. */}}
    retired?.abort();
  }
  function onSharedPowerLifecycle(listener:Listener,options:{observeNotificationSequence?:boolean;observePublicationRevision?:boolean;onReadyRecheck?:Listener;observeFanWakeGeneration?:boolean;observeSuspendSerial?:boolean;onFanWakeRepublished?:Listener;onFanSuspending?:FanSuspendListener;observeGameWakeRecovery?:boolean}={}):()=>void {
    const subscription:Listener=state=>listener(state);
    // Optional scope cancellation shares this same source lifetime and read.
    // Ordinary business subscribers retain publication-metadata deduplication.
    if(options.observeNotificationSequence===true)notificationListeners.add(subscription);
    if(options.observePublicationRevision===true)publicationRevisionListeners.add(subscription);
    if(options.observeGameWakeRecovery===true)gameWakeRecoveryListeners.add(subscription);
    if(options.observeFanWakeGeneration===true)fanWakeListeners.add(subscription);
    if(options.onFanWakeRepublished)fanWakeRepublishListeners.set(subscription,options.onFanWakeRepublished);
    if(options.onFanSuspending)fanSuspendListeners.set(subscription,options.onFanSuspending);
    if(options.observeSuspendSerial===true)suspendListeners.add(subscription);
    if(options.onReadyRecheck)readyRecheckListeners.set(subscription,options.onReadyRecheck);
    listeners.add(subscription);
    if(snapshot)notify(subscription,snapshot);
    let ended=false;
    const release=()=>{if(ended)return;ended=true;gameWakeRecoveryListeners.delete(subscription);fanWakeListeners.delete(subscription);fanWakeRepublishListeners.delete(subscription);fanSuspendListeners.delete(subscription);suspendListeners.delete(subscription);readyRecheckListeners.delete(subscription);notificationListeners.delete(subscription);publicationRevisionListeners.delete(subscription);listeners.delete(subscription);if(!listeners.size)stop();};
    if(!started){
      try{start();}catch(error){release();throw error;}
    }
    return release;
  }
  function requestSharedPowerLifecycleScopedReadback([generation,suspendSerial,notificationSequence]:SharedPowerWriteScope):void {
    // A scope on a Native consumer snapshot can withdraw obsolete admission,
    // but only the power owner's current snapshot can grant it again.
    observe('consumer-scope','ready',{generation,readbackScope:{suspendSerial,notificationSequence}},true);
  }
  return {onSharedPowerLifecycle,requestSharedPowerLifecycleReconcile,requestSharedPowerLifecycleScopedReadback,requestSharedPowerLifecycleReadyConfirmation,beginSharedPowerLifecycleReadback,getSharedPowerLifecycle:copy,getSharedPowerAdmissionRevision:()=>admissionRevision,isSharedFanSuspendSuperseded,getSharedPowerLifecycleDiagnostics,sharedPowerWriteScope};
}

const shared=createSharedPowerLifecycleSource({
  read:signal=>invoke('power.lifecycle',{includeHibernate:false}, {timeoutMs:3000,signal}),
  listen:(name,listener)=>typeof window==='undefined'?()=>{}:on(name,listener),
});
export const onSharedPowerLifecycle=shared.onSharedPowerLifecycle;
export const requestSharedPowerLifecycleReconcile=shared.requestSharedPowerLifecycleReconcile;
export const requestSharedPowerLifecycleScopedReadback=shared.requestSharedPowerLifecycleScopedReadback;
export const requestSharedPowerLifecycleReadyConfirmation=shared.requestSharedPowerLifecycleReadyConfirmation;
export const getSharedPowerLifecycle=shared.getSharedPowerLifecycle;
export const isSharedFanSuspendSuperseded=shared.isSharedFanSuspendSuperseded;
export const getSharedPowerLifecycleDiagnostics=shared.getSharedPowerLifecycleDiagnostics;
export const beginSharedPowerLifecycleReadback=shared.beginSharedPowerLifecycleReadback;
export const getSharedPowerAdmissionRevision=shared.getSharedPowerAdmissionRevision;

/** Confirm a completed consumer operation against the original Ready publication. */
export async function confirmSharedPowerPublication(
  permit: Pick<NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>, 'wire' | 'current'>,
  signal?: AbortSignal,
): Promise<boolean> {
  if (signal?.aborted || !permit.current()) return false;
  const accept = beginSharedPowerLifecycleReadback({ confirmReady: true });
  const fact = await invoke<SharedPowerLifecycleSnapshot>('power.lifecycle', { includeHibernate: false }, { timeoutMs: 3000, signal });
  if (signal?.aborted) return false;
  accept(fact);
  const [generation, suspendSerial, notificationSequence] = permit.wire.powerScope;
  return permit.current() && fact?.known === true && isSharedPowerLifecycleAdmitted(fact) &&
    fact.generation === generation && fact.suspendSerial === suspendSerial &&
    fact.observedNotificationSequence === notificationSequence &&
    fact.publicationRevision === permit.wire.powerPublicationRevision;
}
