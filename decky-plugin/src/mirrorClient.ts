import {validPerformanceMirror,performancePatchAllowed,type PerformanceMirrorView} from './performanceModel';
// Native injects the short-lived credential into the Steam shared context.
// No unauthenticated localhost discovery, persisted credentials or polling.
import { validSteamObservation, type SteamRunningObservation } from './steamRunningContext';
import {validGameSteamContext,type GameSteamContext} from '../../src/bridge/gameSteamContextModel';
export interface Choice { data: string; label: string; disabled?: boolean; }
export interface MirrorField { displayLabel?: string; value: string; choices: Choice[]; supported: boolean; inherited?: boolean; excludeOnRemove?:boolean; sourceRevision?:string; nextValue?:'on'|'off'; }
export type MirrorCommand = 'audioOptimization.setEnabled' | 'game.setField' | 'fan.setEnabled' | 'fan.setPreset' | 'fan.setChoice' | 'frame.setField' | 'touchpad.setField' | 'global.setField' | 'monitor.setEnabled' | 'performance.setControls';
import type {LosslessProgramState} from '../../src/bridge/losslessProgramState';
export interface MirrorFrameSetting {fps:number;ceiling:number;lastFps:number;}
export interface MirrorSnapshot {
  audioOptimization?:import('../../src/bridge/fxSound').FxSoundState;
  virtualController?: {text:string;detail:string;tone:'on'|'off'|'pending'|'warning';locked:boolean};
  losslessProgram?:LosslessProgramState;
  performance?:PerformanceMirrorView;
  performancePowerRevision?: number;
  trainer?: {available:boolean;pending:boolean;notice:string};
  monitor?: {enabled:boolean};
  global?: {fields:Record<string,MirrorField>;tuning?:{revision:number;preset:string;values:Record<string,string>}};
  frames?: {pair:Record<'ac'|'dc',MirrorFrameSetting>;dedicated:boolean};
  touchpads?: {persona:string;fields:Record<string,MirrorField>};
  powerSource?: 'ac' | 'dc' | null;
  provenance?: { kind: 'ymcc-native' | 'unconfirmed'; pid?: number };
  runId: string;
  generation: number;
  revision: number;
  ready: boolean;
  game: null | { label: string; identity: string; fields: Record<string, MirrorField> };
  fan: { supported: boolean; enabled: boolean; preset: string; choices: Choice[]; canToggle?:boolean; pending?:boolean; notice?:string };
  notice?: string;
  actions?: { audioOptimization?:boolean; fan:boolean; game:boolean; frames?:boolean; touchpads?:boolean; global?:boolean; monitor?:boolean; performance?:boolean };
  steam?:SteamRunningObservation;
  gameSteam?:GameSteamContext;
}
type PerformancePowerView = Pick<MirrorSnapshot, 'generation' | 'performancePowerRevision'>;
type WallpaperProof = false | { generation:number; pid:number; identity?:string };
function sameReadyTarget(current:MirrorSnapshot,previous:MirrorSnapshot|null):boolean {
  return current.runId===previous?.runId && current.generation===previous.generation &&
    current.provenance?.pid===previous.provenance?.pid && current.game?.identity===previous.game?.identity;
}
// Only compare copies of the displayed revision during a probe. Revision
// alone cannot establish equality of the controls or optional display fields.
function sameProbePayload(a:unknown,b:unknown,depth=0):boolean {
  if(Object.is(a,b))return true;
  if(depth>=12||!a||!b||typeof a!=='object'||typeof b!=='object')return false;
  if(Array.isArray(a)){
    if(!Array.isArray(b)||a.length!==b.length)return false;
    for(let i=0;i<a.length;i++)if(!sameProbePayload(a[i],b[i],depth+1))return false;
    return true;
  }
  if(Array.isArray(b))return false;
  const keys=Object.keys(a),other=Object.keys(b);
  if(keys.length!==other.length)return false;
  for(let i=0;i<keys.length;i++){
    const k=keys[i];
    if(k!==other[i]||!sameProbePayload(a[k],b[k],depth+1))return false;
  }
  return true;
}
function samePerformancePower(origin: PerformancePowerView, current: MirrorSnapshot | null): boolean {
  return current !== null && origin.generation === current.generation &&
    origin.performancePowerRevision === current.performancePowerRevision;
}
type WriteScope = {
  performancePower?:PerformancePowerView;
  gameTarget?:{generation:number;identity:string|undefined;frame:boolean};
};
function sameWriteView(scope:WriteScope,current:MirrorSnapshot|null):boolean {
  const target=scope.gameTarget;
  return (!target||target.generation===current?.generation&&target.identity===current.game?.identity) &&
    (!scope.performancePower||samePerformancePower(scope.performancePower,current));
}
type MirrorCommandExpectation = Pick<MirrorSnapshot,'runId'|'generation'|'revision'> & {game:Pick<NonNullable<MirrorSnapshot['game']>,'identity'>|null};
export type MirrorPerformanceIntentView = MirrorCommandExpectation & Pick<MirrorSnapshot,'performance'|'performancePowerRevision'> & {actions?:{performance?:boolean}};
export type MirrorFanIntentState = Pick<ClientState,'connected'|'busy'> & {
  snapshot: null | (MirrorCommandExpectation & {
    actions?:{fan?:boolean};
    fan:Pick<MirrorSnapshot['fan'],'enabled'|'preset'|'canToggle'> & {choices:Pick<Choice,'data'|'disabled'>[]};
  });
};
export interface Bootstrap { revoked?: boolean; endpoint: string; token: string; runId: string; hudProtocol?: number; wallpaperProtocol?: number; wallpaperPrefetchProtocol?: number; updaterProtocol?:number; controlsProtocol?:number; frontendBuildId?: string; }
function validBootstrap(value: Bootstrap | undefined): value is Bootstrap {
  const port=typeof value?.endpoint==='string'?/^ws:\/\/127\.0\.0\.1:(\d{1,5})\/mirror$/.exec(value.endpoint)?.[1]:undefined;
  return !!value&&!!port&&Number(port)>=1&&Number(port)<=65535&&typeof value.token==='string'&&!!value.token&&value.token.length<=128&&
    typeof value.runId==='string'&&!!value.runId&&value.runId.length<=64;
}
function sameBootstrap(current:Bootstrap|undefined,previous:Bootstrap|null):boolean {
  // The socket only negotiates version 1. Unsupported versions and omission
  // are equivalent, including when compared with the normalized socket binding.
  return !!current&&!!previous&&current.endpoint===previous.endpoint&&current.runId===previous.runId&&current.token===previous.token&&
    (current.hudProtocol===1)===(previous.hudProtocol===1)&&
    (current.wallpaperProtocol===1)===(previous.wallpaperProtocol===1)&&
    (current.controlsProtocol===1)===(previous.controlsProtocol===1)&&
    (current.updaterProtocol===1)===(previous.updaterProtocol===1);
}
export interface ConnectionTestResult { pid:number;revision:number;elapsedMs:number; }
export interface ClientState { connected: boolean; snapshot: MirrorSnapshot | null; notice: string; busy: boolean; qamReadyReceipt?: number; connectionTest?:{pending:boolean;notice:string;elapsedMs?:number}; }
type ProgramRepaint = (view: Pick<MirrorSnapshot,'runId'|'generation'|'revision'> & {
  qamReadyReceipt?:number; program:LosslessProgramState;
}) => void;
type SnapshotOptions = {when?:()=>boolean; skipDisplayRefresh?:boolean; skipProbeStatus?:boolean; onProgramRepaint?:ProgramRepaint};
// Optional log metadata only; it does not participate in read or recovery decisions.
type SnapshotRequestSource = 'socket-open' | 'socket-open-probe' | 'demand-start' | 'demand-stop' |
  'connection-probe' | 'hud-peer-ready' | 'hidden-snapshot' | 'operation-timeout';
// Fixed local teardown provenance only. No message, URL, credential or identity.
export type DisconnectSource = 'unknown' | 'bootstrap-revoked' | 'bootstrap-changed' | 'demand-ended' | 'plugin-disposed' | 'plugin-pagehide' | 'plugin-initialization-failed' |
  'socket-closing' | 'socket-closed' | 'socket-error' | 'connect-deadline' | 'snapshot-deadline' | 'wallpaper-deadline' | 'message-invalid' | 'send-failed' | 'run-changed';
type WallpaperDeadlineFacts = {firstContextSeq:number;contextSeq:number};
type BootstrapChange = 'binding-unavailable'|'binding-invalid'|'run-id-changed'|'endpoint-changed'|'credential-changed'|'protocol-changed';
export interface DisconnectFacts { source:DisconnectSource; readyStateKnown:boolean;readyState:number;connected:boolean;operationPending:boolean;probePending:boolean;snapshotPending:boolean;wallpaperDeadline?:WallpaperDeadlineFacts;bootstrapChange?:BootstrapChange; }
type DisconnectDetail = Pick<DisconnectFacts,'wallpaperDeadline'|'bootstrapChange'>;
function describeBootstrapChange(previous:Bootstrap,current:Bootstrap|undefined):BootstrapChange {
  if(current==null)return 'binding-unavailable';
  if(!validBootstrap(current))return 'binding-invalid';
  if(current.runId!==previous.runId)return 'run-id-changed';
  if(current.endpoint!==previous.endpoint)return 'endpoint-changed';
  if(current.token!==previous.token)return 'credential-changed';
  return 'protocol-changed'; // Called only for an actual replacement of a live binding.
}
type TdpOutcome = 'write-ack'|'saved-unconfirmed'|'owner-unconfirmed'|'unknown-receipt'|'reply-timeout'|'transport-ended';
type NativeSnapshotFacts = {generation:number;ready:boolean;connectedAgeMs:number|null};
interface TdpActionFacts { generation:number;elapsedMs:number|null;outcome:TdpOutcome;connectedAgeAtSendMs:number|null; }
interface PendingTdp { generation:number;started:number|null;connectedAgeAtSendMs:number|null; }
export interface ClientDeps {
  languageChanged?: (lang:'zh-CN'|'en'|'ja')=>void;
  bootstrap: () => Bootstrap | undefined;
  socket: (url: string) => WebSocket;
  schedule: (action: () => void, delay: number) => ReturnType<typeof setTimeout>;
  cancel: (handle: ReturnType<typeof setTimeout>) => void;
  clientId: string;
  now?: () => number;
  connectionCheckCompleted?: () => void;
  transportDisconnected?: (facts:DisconnectFacts) => void;
  nativeSnapshotObserved?: (facts:NativeSnapshotFacts) => void;
  tdpActionSettled?: (facts:TdpActionFacts) => void;
  buildId?: string;
  steam?:() => SteamRunningObservation;
}
function validChoices(value: unknown): value is Choice[] {
  return Array.isArray(value) && value.length <= 32 && value.every(option => option && (option.disabled === undefined || typeof option.disabled === 'boolean') && typeof option.data === 'string' && option.data.length <= 64 && typeof option.label === 'string' && option.label.length <= 512);
}
function validSnapshot(value: any, runId: string): value is MirrorSnapshot {
  if (!value || value.runId !== runId || !Number.isSafeInteger(value.revision) || value.revision < 0 || !Number.isSafeInteger(value.generation) || value.generation < 0 || typeof value.ready !== 'boolean') return false;
  if (!value.fan || typeof value.fan.enabled !== 'boolean' || typeof value.fan.supported !== 'boolean' || typeof value.fan.preset !== 'string' || !validChoices(value.fan.choices)) return false;
  if (value.game !== null) {
    if (!value.game || typeof value.game.label !== 'string' || typeof value.game.identity !== 'string' || !value.game.fields || typeof value.game.fields !== 'object' || Array.isArray(value.game.fields)) return false;
    const fields = Object.values(value.game.fields) as any[];
    if (fields.length > 16 || !fields.every(field => field && typeof field.value === 'string' && typeof field.supported === 'boolean' && (field.nextValue===undefined||field.nextValue==='on'||field.nextValue==='off') && (field.inherited === undefined || typeof field.inherited === 'boolean') && (field.excludeOnRemove === undefined || typeof field.excludeOnRemove === 'boolean') && (field.sourceRevision===undefined||typeof field.sourceRevision==='string'&&field.sourceRevision.length>0&&field.sourceRevision.length<=128) && validChoices(field.choices))) return false;
  }
  if(value.global!==undefined&&(!value.global||!value.global.fields||typeof value.global.fields!=='object'||Array.isArray(value.global.fields)||Object.keys(value.global.fields).length>8||!Object.values(value.global.fields).every((f:any)=>f&&typeof f.value==='string'&&typeof f.supported==='boolean'&&validChoices(f.choices))))return false;
  const tuning=value.global?.tuning;
  if(tuning!==undefined && (!tuning || !Number.isSafeInteger(tuning.revision) || tuning.revision<0 ||
      !['fps','racing','custom'].includes(tuning.preset) || !tuning.values || typeof tuning.values!=='object' ||
      Array.isArray(tuning.values) || Object.keys(tuning.values).length>12 ||
      !Object.entries(tuning.values).every(([k,v])=>k.length<=32 && typeof v==='string' && v.length<=32)))return false;
  if (value.performancePowerRevision !== undefined &&
      (!Number.isSafeInteger(value.performancePowerRevision) || value.performancePowerRevision < 0)) return false;
  if(value.powerSource !== undefined && value.powerSource !== null && !['ac', 'dc'].includes(value.powerSource)) return false;
  if(value.provenance!==undefined && (!value.provenance || !['ymcc-native','unconfirmed'].includes(value.provenance.kind) || (value.provenance.kind==='ymcc-native' && (!Number.isSafeInteger(value.provenance.pid) || value.provenance.pid<=0))))return false;
  if(value.steam!==undefined&&!validSteamObservation(value.steam))return false;
  if(value.trainer!==undefined&&(!value.trainer||typeof value.trainer.available!=='boolean'||typeof value.trainer.pending!=='boolean'||typeof value.trainer.notice!=='string'||value.trainer.notice.length>300||Object.keys(value.trainer).some(key=>!['available','pending','notice'].includes(key))||value.trainer.available&&!value.game))return false;
  if(value.frames!==undefined && (!value.frames || typeof value.frames.dedicated!=='boolean' || !['ac','dc'].every(side=>{const s=value.frames.pair?.[side];return s && ['fps','ceiling','lastFps'].every(k=>Number.isSafeInteger(s[k])&&s[k]>=0&&s[k]<=300);})))return false;
  if(value.touchpads!==undefined && (!value.touchpads || typeof value.touchpads.persona!=='string' || !value.touchpads.fields || typeof value.touchpads.fields!=='object' || Array.isArray(value.touchpads.fields) || Object.keys(value.touchpads.fields).length>8 || !Object.values(value.touchpads.fields).every((f:any)=>f && typeof f.value==='string' && typeof f.supported==='boolean' && validChoices(f.choices))))return false;
  if(value.virtualController!==undefined){const v=value.virtualController;if(!v||typeof v.text!=='string'||v.text.length>512||typeof v.detail!=='string'||v.detail.length>2048||!['on','off','pending','warning'].includes(v.tone)||typeof v.locked!=='boolean')return false;}
  if(value.performance!==undefined&&!validPerformanceMirror(value.performance))return false;
  if(value.monitor!==undefined&&(!value.monitor||typeof value.monitor.enabled!=='boolean'))return false;
  if(value.audioOptimization!==undefined&&(!value.audioOptimization||['known','installed','running','enabled','selected'].some(key=>typeof value.audioOptimization[key]!=='boolean')||['preset','output','reason'].some(key=>typeof value.audioOptimization[key]!=='string')))return false;
  if(value.losslessProgram!==undefined&&!validLosslessProgram(value.losslessProgram))return false;
  if (value.actions !== undefined && (!value.actions || typeof value.actions.fan !== 'boolean' || typeof value.actions.game !== 'boolean' || value.actions.audioOptimization!==undefined&&typeof value.actions.audioOptimization!=='boolean' || value.actions.frames!==undefined&&typeof value.actions.frames!=='boolean' || value.actions.touchpads!==undefined&&typeof value.actions.touchpads!=='boolean' || value.actions.global!==undefined&&typeof value.actions.global!=='boolean' || value.actions.monitor!==undefined&&typeof value.actions.monitor!=='boolean' || value.actions.performance!==undefined&&typeof value.actions.performance!=='boolean')) return false;
  if (value.fan.canToggle !== undefined && typeof value.fan.canToggle !== 'boolean') return false;
  if(value.fan.pending!==undefined&&typeof value.fan.pending!=='boolean'||value.fan.notice!==undefined&&typeof value.fan.notice!=='string')return false;
  return value.notice === undefined || typeof value.notice === 'string';
}
function validLosslessProgram(value: any): value is LosslessProgramState {
  return !!value&&typeof value.known==='boolean'&&typeof value.running==='boolean'&&
    (value.known||!value.running)&&Object.keys(value).every(key=>key==='known'||key==='running');
}
// Optional gameSteam is display metadata. A stale/new DTO must not reject
// the authenticated core snapshot or cancel an accepted user intent.
function validSnapshotGameSteam(value: MirrorSnapshot,gameSteam:MirrorSnapshot['gameSteam']): boolean {
  if(gameSteam !== undefined && !validGameSteamContext(gameSteam)) return false;
  if(gameSteam?.game){
    let identity: unknown;
    try { identity=JSON.parse(value.game?.identity??''); } catch { return false; }
    const game=gameSteam.game;
    if(!Array.isArray(identity)||identity.length!==5||identity[1]!==game.path||identity[2]!==game.pid||
       identity[3]!==game.processCreated||identity[4]!==game.identityGeneration||
       game.powerGeneration!==undefined&&game.powerGeneration!==String(value.generation))return false;
  }
  return true;
}
// Same existing reply bound; getters must also observe it when a browser
// timeout callback has not run. This is observation, never a new timer.
const connectionProbeTimeoutMs=15000;
const connectionProbeTimeoutNotice='连接实测 15 秒内未取得实际状态；自动重连仍会继续';
export class MirrorClient {
  // A correlated native ready reply proves the sidebar independently of Decky store transport.
  private verifiedRun: string | null = null;
  private visible = false;
  private snapshotDemandEpoch = 0;
  // History for the existing unsubscribe diagnostic only. Never grants readiness.
  private demandHadQamCommit = false;
  private readonly defaultVisibilityOwner = {};
  private readonly visibleOwners = new Set<object>();
  private readonly intentOwners = new Set<object>();
  private passive = false;
  private passiveConsumers=new Set<string>();
  private extraListeners = new Set<(message:unknown)=>void>();
  private disposed = false;
  private epoch = 0;
  private qamReadySequence = 0;
  private attempt = 0;
  // First transport demand only. Scalar diagnostics travel with the first
  // existing snapshot; they never create demand, timers or readiness proof.
  private startupReported=false;
  private startup:null|{at:number;bootstrapReadyMs:number|null;socketOpenMs:number|null;bootstrapMisses:number;socketAttempts:number;retryCount:number;scheduledRetryMs:number}=null;
  private startupClock():number|null {try{const now=this.now();return Number.isFinite(now)?now:null;}catch{return null;}}
  private startupRecord() {
    const value=this.startup,now=value?this.startupClock():null;
    if(!value||now===null||now<value.at||value.bootstrapReadyMs===null||value.socketOpenMs===null)return null;
    return {schema:1,elapsedMs:Math.min(3600000,Math.round(now-value.at)),bootstrapReadyMs:value.bootstrapReadyMs,
      socketOpenMs:value.socketOpenMs,bootstrapMisses:value.bootstrapMisses,socketAttempts:value.socketAttempts,
      retryCount:value.retryCount,scheduledRetryMs:value.scheduledRetryMs};
  }
  // At most16 fixed signatures per client; no healthy work, timer or IO.
  private readonly disconnectFacts=new Set<string>();
  private connectedAt: number | null = null;
  private nativeSnapshotDiagnosticLevel=0;
  private failedOpeningRun: string | null = null;
  private openingProbe: {runId:string|undefined;acknowledged:boolean;preparing:boolean;recheck:boolean;started:number|null} | null = null;
  private openingDeferred=false;
  private sequence = 0;
  private binding: Bootstrap | null = null;
  private waitingForBootstrap = false;
  private socket: WebSocket | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private retryLease: {openingRequested:boolean;expiresAt:number} | null = null;
  private bootstrapWaiters = new Map<object,{active:boolean;queued:boolean;notify:()=>void;stop:()=>void}>();
  private connectDeadline: {expire:()=>void;timer:ReturnType<typeof setTimeout>; expiresAt:number} | null = null;
  private snapshotDeadline: {timer:ReturnType<typeof setTimeout>; expiresAt:number} | null = null;
  private wallpaperDeadline: null | {socket:WebSocket;runId:string;seq:number;appId?:string;timer:ReturnType<typeof setTimeout>;expiresAt:number;expire:()=>void;probeAtSend?:string;proven:WallpaperProof;retried:boolean} = null;
  private wallpaperRetry: ((seq:number)=>void)|null=null;
  private retryingWallpaper:{socket:WebSocket;acknowledged:boolean}|null=null;
  private pending: null | (WriteScope & { id: string; dispatched?:boolean; timer: ReturnType<typeof setTimeout>; expiresAt:number; expire:()=>void; resolve: (value: unknown) => void; reject: (error: Error) => void; tdp?:PendingTdp }) = null;
  private probe: null | {
    id:string;started:number;dispatched?:boolean;awaitingNative?:boolean;firstNative?:boolean;
    deferredCopy?:{revision:number;generation:number;identity?:string;ready:boolean};
    timer:ReturnType<typeof setTimeout>;resolve:(value:ConnectionTestResult)=>void;reject:(error:Error)=>void;
  } = null;
  private operationError: null | { notice:string;runId:string;generation:number;identity:string;performancePower?:PerformancePowerView } = null;
  private listeners = new Map<(state: ClientState) => void, SnapshotOptions>();
  private performanceIntentListeners = new Map<(view: MirrorPerformanceIntentView | null) => void, () => boolean>();
  private fanIntentListeners = new Set<() => void>();
  private connectionListeners = new Set<(state: ClientState) => void>();
  private readonly panelMounts = new WeakMap<ClientState, ClientState>();
  private state: ClientState = { connected: false, snapshot: null, notice: '等待 YMCC 镜像连接', busy: false };
  constructor(private deps: ClientDeps) {}
  // HUD consumers only need link transitions; keep complete snapshots private to control subscribers.
  subscribe(listener: (state: ClientState) => void, options: { connectionOnly: true } | (SnapshotOptions & { connectionOnly?: false; initialPanelState?: ClientState }) = {}) {
    // Initial display notification has the same fault isolation as later updates.
    // Always return ownership so a failed renderer can still unsubscribe.
    if(options.connectionOnly){
      this.connectionListeners.add(listener);
      try{listener(this.connectionState());}catch{}
      return ()=>{this.connectionListeners.delete(listener);};
    }
    const when='when' in options ? options.when : undefined;
    const skipDisplayRefresh='skipDisplayRefresh' in options && options.skipDisplayRefresh;
    const skipProbeStatus='skipProbeStatus' in options && options.skipProbeStatus;
    const onProgramRepaint='onProgramRepaint' in options?options.onProgramRepaint:undefined;
    this.listeners.set(listener,{when,skipDisplayRefresh,skipProbeStatus,onProgramRepaint});
    // publish replaces the entire state even for notice-only changes. Consume
    // the render read once; a publication before layout still needs delivery.
    const initial='initialPanelState' in options && options.initialPanelState;
    const unchanged=initial && this.panelMounts.get(initial)===this.state;
    if(initial)this.panelMounts.delete(initial);
    if(!unchanged)this.notifySnapshot(listener,when);
    return ()=>{this.listeners.delete(listener);};
  }
  private notifySnapshot(listener: (state: ClientState) => void, when?: () => boolean) {
    try{if(!when||when())listener(this.snapshot());}catch{}
  }
  subscribePerformanceIntent(listener: (view: MirrorPerformanceIntentView | null) => void, when: () => boolean) {
    this.performanceIntentListeners.set(listener,when);
    this.notifyPerformanceIntent(listener,when);
    return ()=>{this.performanceIntentListeners.delete(listener);};
  }
  private notifyPerformanceIntent(listener: (view: MirrorPerformanceIntentView | null) => void, when: () => boolean) {
    try{if(when())listener(this.performanceIntentSnapshot());}catch{}
  }
  private connectionState(): ClientState { return { connected: this.state.connected, snapshot: null, notice: '', busy: false }; }
  subscribeFanIntent(listener:(state:MirrorFanIntentState)=>void,when:()=>boolean){
    const notify=()=>{try{if(when())listener(this.fanIntentState());}catch{}};
    this.fanIntentListeners.add(notify);
    notify();
    return ()=>{this.fanIntentListeners.delete(notify);};
  }
  // Fan has independent admission even while other controls wait for Ready.
  fanIntentState():MirrorFanIntentState {
    const {connected,busy,snapshot}=this.state;
    if(!connected||!snapshot)return {connected,busy,snapshot:null};
    const {runId,generation,revision,game,actions,fan}=snapshot;
    return {connected,busy,snapshot:{runId,generation,revision,game:game?{identity:game.identity}:null,
      actions:{fan:actions?.fan===true},fan:{enabled:fan.enabled,preset:fan.preset,canToggle:fan.canToggle===true,
        choices:fan.choices.map(({data,disabled})=>({data,disabled}))}}};
  }
  snapshot(source?: 'panel-mount'): ClientState {
    const state=this.state;
    const copy=structuredClone(state);
    if(source==='panel-mount')this.panelMounts.set(copy,state);
    return copy;
  }
  observeQamCommit(binding: Bootstrap, receipt: number | undefined): void {
    if(this.snapshotWanted() && this.isCurrentQamReadyReceipt(binding,receipt))this.demandHadQamCommit=true;
  }
  isCurrentQamReadyReceipt(binding: Bootstrap, receipt: number | undefined): boolean {
    return receipt!==undefined && !this.disposed && this.socket?.readyState===1 &&
      sameBootstrap(binding,this.binding) && this.state.qamReadyReceipt===receipt;
  }
  // Each direct read and each subscriber gets its own detached projection.
  readonly detachedPerformanceViews=true;
  // A queue owns its projection. Share it only within that queue, for the
  // exact published object, and never keep a retired sidebar snapshot alive.
  createPerformanceQueueReader(): () => MirrorPerformanceIntentView | null {
    const views=new WeakMap<MirrorSnapshot,MirrorPerformanceIntentView>();
    return ()=>{
      const {connected,snapshot}=this.state;
      if(!connected||!snapshot?.ready)return null;
      const retained=views.get(snapshot);
      if(retained)return retained;
      const view=this.performanceIntentSnapshot();
      if(view)views.set(snapshot,view);
      return view;
    };
  }
  // Slider previews recheck live state on every step. Copy only the controls
  // and identity needed by the performance queue, never the whole sidebar.
  performanceIntentSnapshot(): MirrorPerformanceIntentView | null {
    const {connected,snapshot}=this.state;
    if(!connected||!snapshot?.ready)return null;
    const {runId,generation,revision,game,performance,performancePowerRevision,actions}=snapshot;
    return {runId,generation,revision,performancePowerRevision,game:game?{identity:game.identity}:null,
      performance:performance?structuredClone(performance):undefined,actions:{performance:actions?.performance}};
  }
  isBusy(): boolean { return this.state.busy; }
  // Read only: native recovery must see the browser client, not just its TCP peer.
  // No snapshot clone, request, timer or mutation; hidden passive transport counts.
  // Keep the established transport fact during an opening probe for older native
  // readers. Current native reads connectionChecking first and parks its verdict.
  private openingTimedOut(runId:string|undefined):boolean {
    const opening=this.openingProbe;
    return !!runId && !!opening && opening.runId===runId && !opening.acknowledged && opening.started!==null &&
      this.now()-opening.started>=connectionProbeTimeoutMs;
  }
  private bindingStillPublished():boolean {
    const current=this.deps.bootstrap();
    return current?.revoked!==true && sameBootstrap(current,this.binding);
  }
  connectionReady(runId: string | undefined): boolean {
    return !this.disposed && !!runId && this.binding?.runId === runId &&
      this.state.connected && this.socket?.readyState === 1 && this.bindingStillPublished() &&
      this.failedOpeningRun !== runId && !this.openingTimedOut(runId);
  }
  connectionVerified(runId: string | undefined): boolean {
    return !!runId && this.verifiedRun === runId && this.connectionReady(runId) &&
      (!this.openingProbe || this.openingProbe.acknowledged);
  }
  // Finite read-only explanation for the original mode observation. Never
  // expose a binding/token/endpoint, clone a snapshot or acquire demand here.
  connectionDiagnostic(runId: string | undefined): string {
    if(this.disposed)return 'disposed';
    if(!runId)return 'native-run-missing';
    if(!this.binding?.runId)return 'binding-run-missing';
    if(this.binding.runId!==runId)return 'run-mismatch';
    if(!this.bindingStillPublished())return 'transport-unconfirmed';
    if(!this.socket)return 'socket-missing';
    if(this.socket.readyState!==1)return this.socket.readyState===0?'socket-connecting':this.socket.readyState===2?'socket-closing':this.socket.readyState===3?'socket-closed':'socket-unavailable';
    if(!this.state.connected)return 'transport-unconfirmed';
    if(this.failedOpeningRun===runId||this.openingTimedOut(runId))return 'opening-reply-missing';
    return 'connected';
  }
  connectionChecking(runId: string | undefined): boolean {
    return !this.disposed && !!runId && this.binding?.runId===runId && this.openingProbe?.runId===runId &&
      this.bindingStillPublished() && !this.openingTimedOut(runId);
  }
  // Each real QAM opening borrows one bounded read lease. This also checks a
  // retained page whose visibility provider stopped delivering opens. Reuse the
  // original fresh snapshot probe; it never sends/replays a settings operation.
  async checkConnectionOnOpen(): Promise<boolean> {
    if(this.disposed)return false;
    // Resume can deliver the first QAM event before any overdue timer. Drain
    // only an expired lease, through its original owner (never resend a write).
    const lease=this.pending??this.connectDeadline;
    if(lease&&this.now()>=lease.expiresAt){
      if(lease===this.pending)this.openingDeferred=true;
      lease.expire();
      if(this.retryLease)this.retryLease.openingRequested=true;
      return false;
    }
    if(this.probe||this.openingProbe){
      // Coalesce on the current binding only. A missed publication event
      // must not let a retired read block the next real opening until timeout.
      // Do not retire a write just to replace an opening probe.
      if(this.pending||!this.socket)return false;
      const probing=this.socket;
      if(!this.reconcilePublishedBinding()){
        if(this.socket!==probing||this.pending)return false;
        // Both a queued close event and a silent OPEN socket can outlive
        // the old read. Keep the single shared retry and its spent backoff.
        const writable=this.canSend(probing);
        if(!writable||(this.snapshotDeadline&&this.now()>=this.snapshotDeadline.expiresAt)){
          if(writable)this.expireSnapshotDeadline();
          if(this.retryLease)this.retryLease.openingRequested=true;
          return false;
        }
        // A timely untagged push kept this transport healthy. Hand the new
        // opening to a fresh probe without tearing down the socket or view.
        const opening=this.openingProbe;
        if(opening&&this.openingTimedOut(opening.runId))opening.recheck=true;
        if(!this.probe||this.now()-this.probe.started<connectionProbeTimeoutMs)return false;
        this.finishProbe(undefined,connectionProbeTimeoutNotice);
        if(opening||this.socket!==probing)return false;
      }
      if(this.disposed||!this.socket||this.probe||this.openingProbe)return false;
    }
    const retry=this.retryLease;
    if(this.keepQueuedTransportRetry()){
      if(retry&&this.retryLease===retry){
        retry.openingRequested=true;
        // A sleeping renderer can resume before its queued retry callback.
        // connect retires this exact timer. Never advance an unspent delay.
        if(this.now()>=retry.expiresAt)this.connect(this.binding);
      }
      return false;
    }
    if(this.pending){this.openingDeferred=true;return false;}
    // Retire a missed binding change before borrowing the opening's visibility.
    // Otherwise demand-start teardown can retire the probe lease it just created.
    if(this.socket&&this.reconcilePublishedBinding()){
      if(this.disposed||!this.socket||this.probe||this.openingProbe)return false;
      if(this.pending){this.openingDeferred=true;return false;}
    }
    const runId=this.deps.bootstrap()?.runId,opening={runId,acknowledged:false,preparing:true,recheck:false,started:null as number|null};
    this.openingProbe=opening;
    try { this.setVisible(true,opening);opening.preparing=false;await this.testConnection(); } catch {} finally {
      // Only a correlated current-native reply certifies the link. A valid
      // ready:false reply proves connection while business controls still wait.
      // Timeout/missing reply stays unavailable even if TCP remains OPEN.
      const current=this.openingProbe===opening;
      if(current){
        if(!this.disposed&&runId&&this.binding?.runId===runId)this.failedOpeningRun=opening.acknowledged?null:runId;
        this.openingProbe=null;
      }
      if(current&&opening.recheck)void this.checkConnectionOnOpen();
      this.setVisible(false,opening);
      if(current&&!opening.recheck)this.notifyConnectionCheckCompleted();
    }
    return true;
  }
  private notifyConnectionCheckCompleted():void {
    if(!this.disposed){try{this.deps.connectionCheckCompleted?.();}catch{}}
  }
  private reportSnapshotReceipt(epoch:number,socket:WebSocket,view:MirrorSnapshot,notify:boolean):void {
    // Opening checks notify in finally. A direct probe can finish behind a
    // newer view; report the recovered link without republishing its old data.
    if(notify&&!this.disposed&&epoch===this.epoch&&this.socket===socket&&
       !this.openingProbe&&!this.probe&&this.connectionVerified(view.runId))this.notifyConnectionCheckCompleted();
    if(!this.disposed&&epoch===this.epoch&&this.socket===socket&&this.state.snapshot===view)this.noteNativeSnapshot(view);
  }
  private resumeDeferredOpening(epoch:number):void {
    if(this.epoch!==epoch||!this.openingDeferred||this.pending)return;
    this.openingDeferred=false;
    void this.checkConnectionOnOpen();
  }
  private publish(patch: Partial<ClientState>, displayOnly = false) {
    if (!(Object.keys(patch) as (keyof ClientState)[]).some(key => !Object.is(this.state[key], patch[key]))) return;
    const connected = this.state.connected;
    const next = { ...this.state, ...patch };
    const snapshot = next.snapshot, previous = this.state.snapshot;
    // A later native handoff or denial revokes the probe before any listener
    // can reuse it. Hiding the sidebar alone only withdraws the panel view.
    const wallpaper=this.wallpaperDeadline,proof=wallpaper?.proven;
    if(wallpaper&&proof&&snapshot&&snapshot!==previous&&
       (!snapshot.ready||snapshot.provenance?.kind!=='ymcc-native'||snapshot.runId!==wallpaper.runId||
        snapshot.generation!==proof.generation||snapshot.provenance.pid!==proof.pid||snapshot.game?.identity!==proof.identity))
      wallpaper.proven=false;
    // AC/DC changes and renewed power admission can keep the same game and
    // generation. The panel must commit the new controls even on a round trip.
    if(next.connected && snapshot?.ready===true && snapshot.provenance?.kind==='ymcc-native'){
      const samePanel=previous && sameReadyTarget(snapshot,previous) &&
        snapshot.powerSource===previous.powerSource && snapshot.performancePowerRevision===previous.performancePowerRevision;
      next.qamReadyReceipt=(samePanel?this.state.qamReadyReceipt:undefined) ?? ++this.qamReadySequence;
    }else if(next.qamReadyReceipt!==undefined)delete next.qamReadyReceipt;
    // Only opt-in panels ignore test progress. A teardown that also clears
    // business state must still reach every control and pending intent.
    const probeOnly=patch.connectionTest!==undefined&&snapshot===previous&&connected===next.connected&&
      this.state.busy===next.busy&&this.state.notice===next.notice&&this.state.qamReadyReceipt===next.qamReadyReceipt;
    this.state = next;
    // Repaints keep the same control data and receipt. Intent subscribers
    // only need ordinary state publication, including disconnect/revocation.
    if(!displayOnly&&!probeOnly){
      for (const [listener,when] of this.performanceIntentListeners) this.notifyPerformanceIntent(listener,when);
      for(const notify of this.fanIntentListeners)notify();
    }
    for (const [listener,{when,skipDisplayRefresh,skipProbeStatus,onProgramRepaint}] of this.listeners){
      if((displayOnly&&skipDisplayRefresh)||(probeOnly&&skipProbeStatus))continue;
      if(!displayOnly||!onProgramRepaint){this.notifySnapshot(listener,when);continue;}
      // QAM renders only the program lamp. Steam metadata remains available
      // to full-state subscribers without cloning every control for each panel.
      if(snapshot?.losslessProgram===previous?.losslessProgram)continue;
      try{
        if(when&&!when())continue;
        const current=this.state.snapshot;
        if(current?.ready&&current.losslessProgram)onProgramRepaint({
          runId:current.runId,generation:current.generation,revision:current.revision,
          qamReadyReceipt:this.state.qamReadyReceipt,program:{...current.losslessProgram}
        });
      }catch{}
    }
    if (connected !== this.state.connected) for (const listener of this.connectionListeners) { try { listener(this.connectionState()); } catch {} }
  }
  subscribeExtra(listener:(message:unknown)=>void){this.extraListeners.add(listener);return()=>{this.extraListeners.delete(listener);};}
  subscribeWallpaperRetry(listener:(seq:number)=>void){this.wallpaperRetry=listener;return()=>{if(this.wallpaperRetry===listener)this.wallpaperRetry=null;};}
  // Observation-only, one-shot local-binding demand. A feature must still
  // check its own protocol/OFF state and explicitly acquire passive demand.
  // All waiters share the connection owner's existing capped retry timer.
  waitForBootstrap(owner:object,onAvailable:()=>void):()=>void {
    if(this.disposed||!owner||typeof owner!=='object'||typeof onAvailable!=='function')return()=>{};
    const prior=this.bootstrapWaiters.get(owner);if(prior)return prior.stop;
    const waiter={active:true,queued:false,notify:onAvailable,stop:()=>{}};
    waiter.stop=()=>{
      if(!waiter.active)return;waiter.active=false;
      if(this.bootstrapWaiters.get(owner)===waiter)this.bootstrapWaiters.delete(owner);
      // With a live socket only a local-binding wait can own retry. Without
      // transport demand its last waiter must also release that single timer.
      if(!this.bootstrapWaiters.size&&(this.socket||!this.transportWanted()))this.clearRetry();
    };
    this.bootstrapWaiters.set(owner,waiter);
    if(this.retry===null)this.connect();
    return waiter.stop;
  }
  private notifyBootstrapWaiters(raw:Bootstrap|undefined):void {
    if(raw===undefined||raw===null)return;
    for(const [owner,waiter]of this.bootstrapWaiters){
      if(waiter.queued)continue;waiter.queued=true;
      // Never activate a feature on the reader's stack or hand it a stale
      // credential. Its callback rereads the actual current native property.
      void Promise.resolve().then(()=>{
        if(this.disposed||!waiter.active||this.bootstrapWaiters.get(owner)!==waiter)return;
        // Availability may be withdrawn before this microtask runs. Preserve
        // this owner and its spent backoff until a defined native result can
        // actually be consumed; a stale observation must not strand the HUD.
        if(this.deps.bootstrap()==null){
          waiter.queued=false;
          if(this.retry===null)this.recoverConnection();
          return;
        }
        waiter.stop();try{waiter.notify();}catch{}
      });
    }
  }
  setPassiveVisible(value:boolean){this.setPassiveDemand('hud',value);}
  setPassiveDemand(consumer:string,value:boolean){
    if(consumer==='wallpaper'&&!value)this.clearWallpaperDeadline();
    if(value)this.passiveConsumers.add(consumer);else this.passiveConsumers.delete(consumer);
    value=this.passiveConsumers.size>0;
    if(this.disposed||value===this.passive)return;
    this.passive=value;
    if(value&&!this.socket&&this.retry===null){this.attempt=0;this.connect();}
    else if(!this.snapshotWanted()&&!this.passive){this.disconnect('被动显示已关闭',undefined,undefined,'demand-ended');if(this.bootstrapWaiters.size)this.recoverConnection();}
  }
  // All passive consumers share the original connection owner/backoff. A send
  // failure invalidates that socket, but never queues/replays the uncertain
  // payload. The consumer reports its CURRENT context after a fresh connection.
  private sendPassive(message:Record<string,unknown>,beforeSend?:(socket:WebSocket)=>boolean|void):boolean {
    const socket=this.socket;if(!socket)return false;
    let payload:string;try{payload=JSON.stringify(message);}catch{return false;}
    try{
      if(!this.bindingStillPublished()||!this.canSend(socket)||beforeSend?.(socket)===false)return false;
      socket.send(payload);return true;
    }catch{
      if(this.socket===socket){this.disconnect('镜像发送失败；正在重新连接',undefined,undefined,'send-failed');this.recoverConnection();}
      return false;
    }
  }
  private clearWallpaperDeadline():void {
    const pending=this.wallpaperDeadline;this.wallpaperDeadline=null;
    if(pending)this.deps.cancel(pending.timer);
  }
  private canRetryWallpaper(pending:{proven:WallpaperProof;retried:boolean}):boolean {
    return !!pending.proven&&!pending.retried&&!this.probe&&!this.snapshotDeadline;
  }
  private waitForWallpaperResponse(socket:WebSocket,runId:string,seq:number,appId?:string):boolean {
    if(this.socket!==socket||this.binding?.runId!==runId||!this.passiveConsumers.has('wallpaper'))return false;
    const prior=this.wallpaperDeadline;
    let retried=this.retryingWallpaper?.socket===socket;
    if(prior?.socket===socket&&prior.runId===runId){
      if(this.now()<prior.expiresAt){
        // Only the latest selection may acknowledge the original deadline.
        if(seq>prior.seq){prior.seq=seq;prior.appId=appId;prior.probeAtSend=this.probe?.id;prior.proven=false;}
        return true;
      }
      // The page already advanced past the expired card. Spend the one
      // proven retry on this fresh request instead of asking for the old one.
      if(seq<=prior.seq||!this.wallpaperRetry||!this.canRetryWallpaper(prior)){prior.expire();return false;}
      retried=true;
    }
    this.clearWallpaperDeadline();
    const epoch=this.epoch,timeoutMs=10000;
    const expire=():void=>{
      if(this.wallpaperDeadline!==pending||this.epoch!==epoch||this.socket!==socket||!this.passiveConsumers.has('wallpaper'))return;
      this.clearWallpaperDeadline();
      if(this.reconcilePublishedBinding())return;
      // Only a correlated native probe issued after this selection proves a
      // wallpaper-only outage. Renew one read, never a setting or old payload.
      if(this.canRetryWallpaper(pending)&&this.wallpaperRetry){
        const retry={socket,acknowledged:false};
        this.retryingWallpaper=retry;
        try{this.wallpaperRetry(pending.seq);}catch{}finally{this.retryingWallpaper=null;}
        if(this.epoch!==epoch||this.socket!==socket||!this.passiveConsumers.has('wallpaper'))return;
        // A correlated response can already have cleared the retry timer.
        if(this.wallpaperDeadline||retry.acknowledged)return;
      }
      this.disconnect('壁纸状态响应超时；正在重新连接，不重放未确认操作',undefined,undefined,'wallpaper-deadline',
        {wallpaperDeadline:{firstContextSeq:seq,contextSeq:pending.seq}});
      this.recoverConnection();
    };
    const pending={socket,runId,seq,appId,timer:null as unknown as ReturnType<typeof setTimeout>,expiresAt:this.now()+timeoutMs,expire,
      probeAtSend:this.probe?.id,proven:false as WallpaperProof,retried};
    this.wallpaperDeadline=pending;
    pending.timer=this.deps.schedule(expire,timeoutMs);
    return true;
  }
  sendWallpaper(command:'wallpaper.context'|'wallpaper.status'|'wallpaper.neighbors',data:Record<string,unknown>,hostReplaced=false):boolean {
    const withdrawnReady=hostReplaced&&command==='wallpaper.context'&&data.visible===false&&data.requestReady===true;
    if((!withdrawnReady&&!this.passiveConsumers.has('wallpaper'))||!this.state.connected||!this.socket||this.binding?.wallpaperProtocol!==1)return false;
    if(command==='wallpaper.neighbors'&&this.binding?.wallpaperPrefetchProtocol!==1)return false;
    const runId=this.binding.runId,seq=data.contextSeq,visible=data.visible,appId=typeof data.appId==='string'?data.appId:undefined;
    // The wallpaper host discards invalid selections without a reply. They
    // must not start or supersede the shared transport's unanswered lease.
    if(command==='wallpaper.context'&&(typeof seq!=='number'||!Number.isSafeInteger(seq)||seq<0||
       !appId||!/^\d{1,20}$/.test(appId)||!/[1-9]/.test(appId)||
       (appId.length===20&&appId>'18446744073709551615')))return false;
    // Serialize first, then arm before send so local JSON failures stay local
    // and an immediate correlated reply can cancel without leaving a timer.
    return this.sendPassive({...data,command,runId},socket=>{
      if(command!=='wallpaper.context'||typeof seq!=='number')return;
      if(visible===true)return this.waitForWallpaperResponse(socket,runId,seq,appId);
      else if(visible===false&&this.wallpaperDeadline&&seq>=this.wallpaperDeadline.seq)this.clearWallpaperDeadline();
    });
  }
  private controlsChannel(kind:unknown){
    return kind==='display'||kind==='quick'||kind==='monitorMenu'||kind==='musicMenu'||kind==='rumbleMenu'?kind:'controls';
  }
  sendControls(data:Record<string,unknown>){
    if(!this.passiveConsumers.has(this.controlsChannel(data.kind))||!this.state.connected||!this.socket||this.binding?.controlsProtocol!==1)return false;
    return this.sendPassive({...data,command:'controls.request',runId:this.binding.runId});
  }
  sendUpdater(command:'updater.status'|'updater.request',data:Record<string,unknown>):boolean {
    if(!this.passiveConsumers.has('updater')||!this.state.connected||!this.socket||this.binding?.updaterProtocol!==1)return false;
    return this.sendPassive({...data,command,runId:this.binding.runId});
  }
  updaterSupported(){return this.binding?.updaterProtocol===1;}
  updaterRunId(){return this.binding?.runId;}
  private snapshotWanted(){return this.visible||this.intentOwners.size>0||this.pending!==null;}
  private transportWanted(){return this.snapshotWanted()||this.passive;}
  private wanted(){return this.transportWanted()||this.bootstrapWaiters.size>0;}
  private passiveRecoveryWanted(){return (this.passiveConsumers.has('controls')||this.passiveConsumers.has('display'))&&this.binding?.controlsProtocol===1||this.passiveConsumers.has('connection')||this.passiveConsumers.has('hud')&&this.binding?.hudProtocol===1||this.passiveConsumers.has('wallpaper')&&this.binding?.wallpaperProtocol===1||this.passiveConsumers.has('updater')&&this.binding?.updaterProtocol===1;}
  // Stable-connection age and probe duration must not follow system clock corrections.
  private now(){return this.deps.now?.()??globalThis.performance?.now?.()??Date.now();}
  sendHud(command:'hud.status'|'hud.ack',status:unknown,ok?:boolean):boolean {
    if(command!=='hud.status'&&command!=='hud.ack')return false;
    if(!this.passiveConsumers.has('hud')||!this.state.connected||!this.socket||this.binding?.hudProtocol!==1)return false;
    return this.sendPassive({command,runId:this.binding.runId,status,...(ok===undefined?{}:{ok})});
  }
  // Delayed accepted user intent owns business snapshots only until it settles.
  // Closing a QAM view is not a disconnect/cancel boundary. Real unload, binding
  // and source changes still use the original invalidation and never replay writes.
  setIntentPending(owner:object, active:boolean) {
    if(this.disposed)return;
    const wanted=this.snapshotWanted();
    if(active)this.intentOwners.add(owner);else this.intentOwners.delete(owner);
    this.syncSnapshotDemand(wanted);
  }
  private syncSnapshotDemand(wasWanted:boolean) {
    const wanted=this.snapshotWanted();
    if(wanted===wasWanted)return;
    const demandEpoch=++this.snapshotDemandEpoch;
    const hadCommit=this.demandHadQamCommit;
    this.demandHadQamCommit=false;
    if(wanted){
      // A quiet passive socket has no deadline to notice a missed binding
      // event. Reconcile at demand start rather than stranding the opening.
      if(this.socket&&this.reconcilePublishedBinding())return;
      if(this.snapshotDemandEpoch!==demandEpoch||!this.snapshotWanted())return;
      if(this.socket&&this.state.connected&&this.binding)this.requestSnapshot(this.socket,this.binding.runId,'demand-start');
      else if(!this.keepQueuedTransportRetry()){
        if(!this.socket)this.attempt=0;
        this.connect();
      }
    }else if(!this.passive){this.disconnect('侧栏已隐藏',undefined,undefined,'demand-ended');if(this.bootstrapWaiters.size)this.recoverConnection();}
    else {
      this.pauseSnapshotDemand('demand-stop',hadCommit);
      // Sending the pause may synchronously deliver a reopened panel's view.
      if(this.snapshotDemandEpoch===demandEpoch)this.publish({snapshot:null});
    }
  }
  private keepQueuedTransportRetry():boolean {
    if(!this.passive||this.socket||this.retry===null)return false;
    // Display demand and automatic QAM checks cannot restart an outage's
    // backoff. A missed new native binding or OFF still takes effect now.
    this.bootstrapChanged();
    return true;
  }
  setVisible(visible: boolean, owner: object = this.defaultVisibilityOwner) {
    if(this.disposed)return;
    const wanted=this.snapshotWanted();
    // QAM can mount more than one Content. A hidden page must not revoke
    // another page's authenticated snapshot or an accepted background command.
    if(visible)this.visibleOwners.add(owner);else this.visibleOwners.delete(owner);
    visible=this.visibleOwners.size>0;
    if(visible===this.visible)return;
    this.visible=visible;
    if(!visible)this.finishProbe(undefined,'侧栏已隐藏');
    this.syncSnapshotDemand(wanted);
  }
  bootstrapChanged(): void {
    if (!this.wanted() || this.disposed) return;
    const current = this.deps.bootstrap();
    this.notifyBootstrapWaiters(current);
    if(current?.revoked===true){this.disconnect('YMCC 已关闭镜像连接',undefined,undefined,'bootstrap-revoked');return;}
    // Missing or malformed native data carries no usable new identity. Keep
    // the queued retry and spent backoff through repeated notifications. A
    // valid correction still replaces it immediately; revoked OFF wins above.
    if(this.retry!==null&&!validBootstrap(current))return;
    if (sameBootstrap(current,this.binding) && (this.socket || this.retry !== null && !this.waitingForBootstrap)) return;
    let detail:DisconnectDetail|undefined;
    try{
      if(this.socket&&this.binding&&typeof this.deps.transportDisconnected==='function'&&this.disconnectFacts.size<16)
        detail={bootstrapChange:describeBootstrapChange(this.binding,current)};
    }catch{} // Optional attribution cannot prevent teardown.
    this.disconnect('YMCC 会话连接已更新，正在重新读取状态',undefined,undefined,'bootstrap-changed',detail);
    this.attempt = 0; this.connect();
  }
  private rejectUnsentBinding(reason: string) {
    if(this.visible||this.intentOwners.size){
      // Active readers still own the view until the binding event arrives.
      this.openingDeferred=false;
      const pending=this.pending;
      this.pending=null;
      if(pending){this.deps.cancel(pending.timer);pending.reject(new Error(reason));}
      this.publish({busy:false});
      return;
    }
    // A hidden panel may have kept snapshot demand solely for this write.
    // The retired binding cannot carry a pause. Release it before notifying
    // subscribers, then let only surviving consumers request a new transport.
    this.disconnect(reason,reason,undefined,'bootstrap-changed');
    if(this.wanted()&&!this.socket&&this.retry===null&&!this.disposed)this.connect();
  }
  private noteTdp(pending:PendingTdp, outcome:TdpOutcome):void {
    try{
      const now=this.startupClock(),started=pending.started;
      this.deps.tdpActionSettled?.({generation:pending.generation,outcome,
        elapsedMs:now!==null&&started!==null&&now>=started?Math.min(3600000,Math.round(now-started)):null,
        connectedAgeAtSendMs:pending.connectedAgeAtSendMs});
    }catch{} // Receipt diagnostics do not own the write or its lifecycle.
  }
  private endConnectionHealth():void {
    this.verifiedRun=null;
    this.nativeSnapshotDiagnosticLevel=0;
    // Use the same existing stable-connection threshold for close, failed send
    // and response deadline. Brief flaps must retain their capped backoff.
    if(this.connectedAt!==null&&this.now()-this.connectedAt>=30000)this.attempt=0;
    this.connectedAt=null;
  }
  private noteNativeSnapshot(snapshot:MirrorSnapshot):void {
    // Record the browser's own receipt, not a later native mode sample. A
    // transport can report verification and then business readiness once each.
    const report=this.deps.nativeSnapshotObserved,level=snapshot.ready?2:1;
    if(!report||level<=this.nativeSnapshotDiagnosticLevel||snapshot.provenance?.kind!=='ymcc-native')return;
    try{
      if(!this.connectionVerified(snapshot.runId))return;
      this.nativeSnapshotDiagnosticLevel=level;
      const age=this.connectedAt===null?null:this.now()-this.connectedAt;
      report({generation:snapshot.generation,ready:snapshot.ready,connectedAgeMs:age!==null&&Number.isFinite(age)&&age>=0?Math.min(3600000,Math.round(age)):null});
    }catch{} // Diagnostics cannot affect the receipt or recovery.
  }
  private captureDisconnect(source:DisconnectSource,socket:WebSocket|null,bootstrapChange?:BootstrapChange):DisconnectFacts|null {
    try{
      if(!socket||typeof this.deps.transportDisconnected!=='function'||this.disconnectFacts.size>=16)return null;
      let raw:unknown;try{raw=socket.readyState;}catch{}
      const known=Number.isInteger(raw)&&typeof raw==='number'&&raw>=0&&raw<=3;
      return {source,readyStateKnown:known,readyState:known?raw as number:0,connected:this.state.connected,
        operationPending:this.pending!==null,probePending:this.probe!==null,snapshotPending:this.snapshotDeadline!==null,
        ...(bootstrapChange?{bootstrapChange}:{})};
    }catch{return null;}
  }
  private noteDisconnect(facts:DisconnectFacts|null,wallpaperDeadline?:WallpaperDeadlineFacts):void {
    if(!facts)return;
    try{
      // Changing selection counters must not consume more diagnostic slots.
      const signature=JSON.stringify(facts);
      if(this.disconnectFacts.has(signature)||this.disconnectFacts.size>=16)return;
      this.disconnectFacts.add(signature);this.deps.transportDisconnected?.(wallpaperDeadline?{...facts,wallpaperDeadline}:facts);
    }catch{} // Logging cannot interrupt teardown or its existing reconnect.
  }
  private disconnect(reason: string, pendingReason = '连接已结束，操作结果需重新确认', closeCause?:'snapshot-timeout', source:DisconnectSource='unknown',detail?:DisconnectDetail) {
    // Retire the complete old transport before notifying render subscribers.
    // They may synchronously reconnect and submit a NEW explicit intent. Only
    // captured promises/socket belong to this teardown; never clear new work.
    const probe=this.probe,pending=this.pending,old=this.socket,opening=this.openingProbe;
    const diagnostic=this.captureDisconnect(source,old,detail?.bootstrapChange);
    this.probe=null;this.pending=null;this.socket=null;
    // Return the retired probe's visibility before subscribers can reconnect.
    // Its later finally cannot pause a replacement or clear a real page owner.
    this.openingProbe=null;
    this.openingDeferred=false;
    if(opening&&this.visibleOwners.delete(opening))this.visible=this.visibleOwners.size>0;
    this.operationError=null;this.endConnectionHealth();
    ++this.epoch;
    this.demandHadQamCommit=false;
    this.clearRetry();
    if (this.connectDeadline !== null) { this.deps.cancel(this.connectDeadline.timer); this.connectDeadline = null; }
    this.clearSnapshotDeadline();this.clearWallpaperDeadline();
    if(probe)this.deps.cancel(probe.timer);
    if(pending)this.deps.cancel(pending.timer);
    this.publish({connected:false,snapshot:null,busy:false,notice:reason,
      ...(probe?{connectionTest:{pending:false,elapsedMs:Math.max(0,this.now()-probe.started),notice:reason}}:{})});
    // Native peerClose records numeric deadlines: 4001 for snapshot, 4002
    // for wallpaper. Do not send a reason string or use the code for recovery.
    try { if(closeCause==='snapshot-timeout')old?.close(4001);else if(source==='wallpaper-deadline')old?.close(4002);else old?.close(); } catch {}
    if(pending)pending.reject(new Error(pendingReason));
    if(probe)probe.reject(new Error(reason));
    if(pending?.tdp)this.noteTdp(pending.tdp,'transport-ended');
    this.noteDisconnect(diagnostic,detail?.wallpaperDeadline);
  }
  private clearRetry():void {
    const timer=this.retry;this.retry=null;this.retryLease=null;
    if(timer!==null)this.deps.cancel(timer);
  }
  private canSend(socket:WebSocket,pendingReason='连接中断；不自动重放设置操作'):boolean {
    if(this.socket!==socket)return false;
    // CLOSING and CLOSED can silently discard sends before the close event.
    const ready=socket.readyState;
    if(ready!==2&&ready!==3)return true;
    this.disconnect('连接已中断',pendingReason,undefined,ready===2?'socket-closing':'socket-closed');
    this.recoverConnection();
    return false;
  }
  private recoverConnection() {
    if(!this.wanted()||this.disposed||(this.socket&&!this.bootstrapWaiters.size)||this.retry!==null)return;
    // HUD demand survives a hidden sidebar and long outages. Back off without
    // creating timers or business polling while the shared socket is healthy.
    const background=this.passiveRecoveryWanted();
    const delays=[250,1000,3000,10000,30000];
    const delay=delays[Math.min(this.attempt,delays.length-1)],recoveryEpoch=this.epoch;
    this.attempt=Math.min(this.attempt+1,delays.length);
    if(this.startup){this.startup.retryCount=Math.min(1000000,this.startup.retryCount+1);this.startup.scheduledRetryMs=Math.min(3600000,this.startup.scheduledRetryMs+delay);}
    const lease={openingRequested:false,expiresAt:this.now()+delay};this.retryLease=lease;
    this.retry=this.deps.schedule(()=>{
      if(recoveryEpoch!==this.epoch||this.retryLease!==lease)return;
      this.retry=null;this.retryLease=null;this.connect(lease.openingRequested?this.binding:null);
    },delay);
    this.publish({notice:!this.transportWanted()?'等待 YMCC 提供镜像连接':background?'HUD 后台连接中断，正在自动重连':'侧栏连接中断，正在自动重连'});
  }
  private finishProbe(snapshot?:MirrorSnapshot,error?:string,receiptElapsedMs?:number,exactAt?:number):void {
    const probe=this.probe;if(!probe)return;
    const elapsedMs=receiptElapsedMs??Math.max(0,this.now()-probe.started);
    if(!error&&elapsedMs>=connectionProbeTimeoutMs)error=connectionProbeTimeoutNotice;
    if(!error&&snapshot?.provenance?.kind==='ymcc-native'&&snapshot.runId===this.binding?.runId){
      // The current probe proved the transport even if the controls still wait.
      this.failedOpeningRun=null;
      this.verifiedRun=snapshot.runId;
      if(this.openingProbe?.runId===snapshot.runId)this.openingProbe.acknowledged=true;
    }
    this.probe=null;this.deps.cancel(probe.timer);
    // A newer view may have arrived before this reply or inside a subscriber.
    const current=this.state.snapshot;
    if(!error&&snapshot?.ready&&snapshot.provenance?.kind==='ymcc-native'&&
      current?.ready&&current.provenance?.kind==='ymcc-native'&&sameReadyTarget(current,snapshot)) {
      // Only the exact reply can qualify one wallpaper retry. A newer push
      // can supersede its revision without invalidating the shared link.
      const wallpaper=this.wallpaperDeadline;
      if(wallpaper&&wallpaper.socket===this.socket&&wallpaper.runId===snapshot.runId&&
        exactAt!==undefined&&exactAt<wallpaper.expiresAt&&probe.id!==wallpaper.probeAtSend)
        wallpaper.proven={generation:snapshot.generation,pid:snapshot.provenance.pid!,identity:snapshot.game?.identity};
      const result={pid:snapshot.provenance.pid!,revision:snapshot.revision,elapsedMs};
      this.publish({connectionTest:{pending:false,elapsedMs,notice:`连接实测通过 · YMCC ${result.pid} · ${elapsedMs} ms`}});probe.resolve(result);
    }else {
      const notice=error??'YMCC 已回复，但实际状态尚未就绪';
      // A close notification can synchronously reopen the panel. Retire the
      // last reader's deadline and view first, but never renew an active intent.
      const withdrawn=!this.snapshotWanted();
      if(withdrawn)this.clearSnapshotDeadline();
      this.publish({...(withdrawn?{snapshot:null}:{}),connectionTest:{pending:false,elapsedMs,notice}});probe.reject(new Error(notice));
    }
  }
  private expireProbe(elapsedMs:number,lateReply=false):void {
    // A late tagged reply and the timer can arrive in either order after
    // resume. The last hidden reader must not cancel silent-socket recovery.
    // Independent panel deadlines and timely untagged pushes stay intact.
    const opening=this.openingProbe;
    if(opening&&this.probe?.dispatched&&this.passiveConsumers.has('connection')&&
       this.visibleOwners.size===1&&this.visibleOwners.has(opening)&&!this.intentOwners.size&&!this.pending&&
       this.snapshotDeadline&&elapsedMs>=connectionProbeTimeoutMs){
      // An overdue echo is traffic, not proof. Give the retained socket one
      // fresh read. A second miss still takes the ordinary outage backoff.
      if(lateReply&&this.failedOpeningRun!==opening.runId){
        this.clearSnapshotDeadline();
        opening.recheck=true;
      }else{
        this.expireSnapshotDeadline();
        return;
      }
    }
    this.finishProbe(undefined,connectionProbeTimeoutNotice,elapsedMs);
  }
  // A fresh authenticated snapshot round trip; no settings write or device action.
  testConnection():Promise<ConnectionTestResult> {
    if(this.disposed||!this.visible)return Promise.reject(new Error('请先打开侧栏再实测连接'));
    if(this.pending||this.probe)return Promise.reject(new Error('请等待当前操作完成'));
    const id='probe:'+this.deps.clientId+':'+(++this.sequence),started=this.now();
    // Preserve the original bound from actual probe start, including slow
    // visibility setup. Repeated reads never renew it.
    if(this.openingProbe?.started===null)this.openingProbe.started=started;
    return new Promise((resolve,reject)=>{
      const timer=this.deps.schedule(()=>{
        if(this.probe?.id!==id)return;
        this.expireProbe(Math.max(0,this.now()-started));
      },connectionProbeTimeoutMs);
      const probe={id,started,timer,resolve,reject};this.probe=probe;
      this.publish({connectionTest:{pending:true,notice:'正在向 YMCC 请求最新状态…'}});
      // A subscriber may end this opening or replace the native connection.
      // A cancelled caller must not borrow the replacement's probe or demand.
      if(this.disposed||this.probe!==probe)return;
      try {
        const socket=this.socket;
        if(socket&&!this.bindingStillPublished()){
          this.finishProbe(undefined,'连接已变化，本次实测未发送');
          return;
        }
        if(socket&&!this.canSend(socket))return;
        // OPEN may precede the first snapshot. Send this existing correlated
        // read now; waiting for another open event can strand its proof.
        if(socket&&(this.state.connected||socket.readyState===1)&&this.binding)this.requestSnapshot(socket,this.binding.runId,'connection-probe');
        else if(!socket)this.connect();
      }catch {if(this.probe===probe)this.finishProbe(undefined,'连接实测请求发送失败');}
    });
  }

  private clearSnapshotDeadline(){if(this.snapshotDeadline!==null){this.deps.cancel(this.snapshotDeadline.timer);this.snapshotDeadline=null;}}
  private reconcilePublishedBinding():boolean {
    const current=this.deps.bootstrap();
    if(current?.revoked!==true&&(!validBootstrap(current)||sameBootstrap(current,this.binding)))return false;
    this.bootstrapChanged();
    return true;
  }
  private expireSnapshotDeadline(){
    this.clearSnapshotDeadline();
    if(this.reconcilePublishedBinding())return;
    this.disconnect('YMCC 状态响应超时；正在重新连接，不重放未确认操作',undefined,'snapshot-timeout','snapshot-deadline');
    this.recoverConnection();
  }
  private pauseSnapshotDemand(requestSource:SnapshotRequestSource,hadCommit=false){
    this.clearSnapshotDeadline();
    const socket=this.socket;
    // CONNECTING has not sent demand. Let the open handler use current demand
    // rather than throwing on send and tearing down the shared handshake.
    if(!socket||socket.readyState===0||!this.binding)return;
    // A failed pause also invalidates the shared passive transport.
    // Use its existing owner/backoff; never replay a business operation.
    const epoch=this.epoch,demand=this.snapshotDemandEpoch;
    // Reading the binding can synchronously reopen the panel or start a
    // newer hide. Check again at the actual send, including on the same socket.
    const stillHidden=()=>!this.disposed&&this.socket===socket&&this.epoch===epoch&&
      this.snapshotDemandEpoch===demand&&!this.snapshotWanted();
    if(this.sendPassive({command:'snapshot',runId:this.binding.runId,subscribe:false,requestSource,...(hadCommit?{qamHadReadyCommit:true}:{})},stillHidden))return;
    // A missing or changed binding can reject the pause before sendPassive
    // reaches the socket. Retire only the still-hidden transport we observed.
    if(!stillHidden())return;
    this.disconnect('镜像连接已变化，正在重新确认',undefined,undefined,'bootstrap-changed');
    if(this.wanted()&&!this.socket&&this.retry===null&&!this.disposed)this.connect();
  }
  private snapshotSendExpired():boolean {
    if(!this.snapshotDeadline&&!this.probe)return false;
    const now=this.now();
    if(this.snapshotDeadline&&now>=this.snapshotDeadline.expiresAt){
      this.expireSnapshotDeadline();
      return true;
    }
    if(this.probe&&now-this.probe.started>=connectionProbeTimeoutMs){
      this.finishProbe(undefined,connectionProbeTimeoutNotice);
      return true;
    }
    return false;
  }
  private openingSnapshotSocket: WebSocket | null = null;
  private requestSnapshot(socket:WebSocket,runId:string,source:SnapshotRequestSource) {
    // The open handler sends the current demand and any probe nonce after
    // both synchronous subscribers and first-proof setup have finished.
    if(this.openingSnapshotSocket===socket)return;
    // The opening check is about to issue its correlated fresh read. Acquiring
    // visibility must not send an ordinary read that this same probe discards.
    // Only this synchronous handoff is coalesced; all later requests stay fresh.
    if(this.openingProbe?.preparing)return;
    const demandEpoch=this.snapshotDemandEpoch;
    const probe=this.probe;
    if(this.binding?.runId!==runId||!this.bindingStillPublished()||!this.canSend(socket))return;
    // A binding provider can reenter visibility handling. Skip Steam entirely
    // if the panel closed or a newer opening already requested its own view.
    if(demandEpoch!==this.snapshotDemandEpoch||this.probe!==probe||!this.snapshotWanted())return;
    if(this.snapshotSendExpired())return;

    let observation:SteamRunningObservation|undefined;
    if(this.deps.steam){try{const value=this.deps.steam();observation=validSteamObservation(value)?value:{availability:'unavailable'};}catch{observation={availability:'unavailable'};}}
    const startup=this.startupRecord();
    const requestSource=source==='socket-open'&&probe?'socket-open-probe':source;
    try {
      const payload=JSON.stringify({command:'snapshot',runId,requestSource,clientId:this.deps.clientId,...(typeof this.deps.buildId==='string'&&/^[a-f0-9]{64}$/.test(this.deps.buildId)?{buildId:this.deps.buildId}:{}),...(probe?{probeId:probe.id}:{}),...(observation?{steam:observation}:{}),...(startup?{clientStartup:startup}:{})});
      // Reading Steam context can synchronously change demand or start a
      // separate probe. The outer read must not borrow that probe's nonce.
      if(demandEpoch!==this.snapshotDemandEpoch||this.probe!==probe||!this.snapshotWanted()||this.binding?.runId!==runId||!this.canSend(socket))return;
      if(!this.bindingStillPublished()){
        if(probe&&this.probe===probe)this.finishProbe(undefined,'连接已变化，本次实测未发送');
        return;
      }
      // Steam observation can outlast either deadline while its timer is queued.
      if(this.snapshotSendExpired())return;
      // The final binding read can hide the panel or replace the probe.
      // A retired opening must neither arm a deadline nor undo the pause.
      if(this.socket!==socket||this.snapshotDemandEpoch!==demandEpoch||
         this.probe!==probe||!this.snapshotWanted())return;
      // Arm only for an admitted request, but before send so a synchronous
      // reply can cancel it. Repeated demand does not extend an existing lease.
      if(this.connectDeadline===null&&this.snapshotDeadline===null){
        const timeoutMs=15000;
        const epoch=this.epoch,pending={timer:null as unknown as ReturnType<typeof setTimeout>,expiresAt:this.now()+timeoutMs};
        this.snapshotDeadline=pending;
        pending.timer=this.deps.schedule(()=>{
          if(this.snapshotDeadline!==pending||epoch!==this.epoch||this.socket!==socket||!this.snapshotWanted())return;
          this.expireSnapshotDeadline();
        },timeoutMs);
      }
      if(probe)probe.dispatched=true;
      socket.send(payload);
      if(startup){this.startupReported=true;this.startup=null;}
    }
    catch {
      if (this.socket !== socket || this.binding?.runId !== runId) return;
      // Retire the failed transport before its notification can reconnect.
      // The original disconnect settles only its captured probe and socket.
      this.disconnect('镜像状态请求发送失败；正在重新连接',undefined,undefined,'send-failed');
      this.recoverConnection();
    }
  }
  private connect(retryOpeningBinding:Bootstrap|null=null) {
    if (!this.wanted() || this.disposed) return;
    if(!this.startupReported&&!this.startup&&this.transportWanted()){
      const at=this.startupClock();if(at!==null)this.startup={at,bootstrapReadyMs:null,socketOpenMs:null,bootstrapMisses:0,socketAttempts:0,retryCount:0,scheduledRetryMs:0};
    }
    if(this.socket){
      if(this.bootstrapWaiters.size){const current=this.deps.bootstrap();this.notifyBootstrapWaiters(current);if(current?.revoked===true)this.disconnect('YMCC 已关闭镜像连接',undefined,undefined,'bootstrap-revoked');else if(current==null)this.recoverConnection();}
      return;
    }
    this.clearRetry();
    const raw = this.deps.bootstrap();
    this.notifyBootstrapWaiters(raw);
    if(raw?.revoked===true){this.disconnect('YMCC 已关闭镜像连接',undefined,undefined,'bootstrap-revoked');return;}
    // A wait lease may observe availability but cannot create a socket. The
    // original visible/passive feature owner supplies all transport authority.
    if(!this.transportWanted()){if(raw==null)this.recoverConnection();return;}
    if (!validBootstrap(raw)) {
      if(this.startup)this.startup.bootstrapMisses=Math.min(1000000,this.startup.bootstrapMisses+1);
      this.waitingForBootstrap=true;
      this.publish({ connected: false, snapshot: null, notice: '等待 YMCC 提供镜像连接' });
      if(!this.binding)this.finishProbe(undefined,'YMCC 尚未提供镜像连接');
      // YMCC may start after this document, with its notification missed. The
      // existing wanted-owner backoff may reread an absent local binding; no
      // socket exists until a complete loopback identity passes validation.
      // Malformed bindings also retry validation, covering a missed correction event.
      this.recoverConnection();
      return;
    }
    this.waitingForBootstrap=false;
    const socketStarted=this.startup?this.startupClock():null;
    if(this.startup){
      if(this.startup.bootstrapReadyMs===null&&socketStarted!==null&&socketStarted>=this.startup.at)this.startup.bootstrapReadyMs=Math.min(3600000,Math.round(socketStarted-this.startup.at));
      this.startup.socketAttempts=Math.min(1000000,this.startup.socketAttempts+1);
    }
    const boot = { endpoint:raw.endpoint,token:raw.token,runId:raw.runId,...(raw.hudProtocol===1?{hudProtocol:1}:{}),...(raw.wallpaperProtocol===1?{wallpaperProtocol:1}:{}),...(raw.controlsProtocol===1?{controlsProtocol:1}:{}),...(raw.updaterProtocol===1?{updaterProtocol:1}:{}) };
    this.binding = boot;
    const epoch = ++this.epoch;
    let socket: WebSocket;
    try { socket = this.deps.socket(`${boot.endpoint}?token=${encodeURIComponent(boot.token)}`); }
    catch { this.publish({connected:false,snapshot:null,notice:'镜像连接创建失败'});this.recoverConnection();return; }
    this.socket = socket;
    const connectTimeoutMs=10000;
    const expireConnect=():void=>{
      if(this.connectDeadline!==pending||epoch!==this.epoch||lost)return;
      if(this.reconcilePublishedBinding())return;
      this.deps.cancel(pending.timer);
      this.connectDeadline=null;
      closeSource='connect-deadline';
      try { socket.close(); } catch {}
      closed();
    };
    const pending={timer:null as unknown as ReturnType<typeof setTimeout>,expiresAt:this.now()+connectTimeoutMs,expire:expireConnect};
    const connectExpired=()=>{
      if(this.connectDeadline!==pending||this.now()<pending.expiresAt)return false;
      expireConnect();
      return true;
    };
    let opened=false;
    socket.addEventListener('open', () => {
      if (opened || epoch !== this.epoch || !this.wanted() || connectExpired() || this.reconcilePublishedBinding()) return;
      opened=true;
      if(this.startup&&socketStarted!==null){const now=this.startupClock();if(now!==null&&now>=socketStarted)this.startup.socketOpenMs=Math.min(3600000,Math.round(now-socketStarted));}
      const previousOpening=this.openingSnapshotSocket;
      this.openingSnapshotSocket=socket;
      try{
        if(this.passive){
          if(this.connectDeadline!==null){this.deps.cancel(this.connectDeadline.timer);this.connectDeadline=null;}
          this.connectedAt=this.now();
          // Passive readiness does not depend on business snapshots.
          this.publish({connected:true,snapshot:null,notice:''});
        }
        if(epoch!==this.epoch)return;
        // A QAM opening during backoff can borrow this socket-open read even
        // if the sidebar is already visible. Never borrow across bindings.
        const visibleRetry=this.visible&&this.failedOpeningRun===boot.runId&&!this.probe&&!this.pending&&!this.openingProbe;
        if(visibleRetry||sameBootstrap(boot,retryOpeningBinding)||(!this.snapshotWanted()&&this.passiveConsumers.has('connection')))void this.checkConnectionOnOpen();
      }finally{this.openingSnapshotSocket=previousOpening;}
      if(epoch===this.epoch&&this.snapshotWanted())this.requestSnapshot(socket,boot.runId,'socket-open');
    });
    // Hiding QAM drops the controls, not the ordering of this socket's replies.
    let acceptedRevision = -1;
    socket.addEventListener('message', (event: MessageEvent) => {
      if (epoch !== this.epoch || !this.wanted() || typeof event.data !== 'string') return;
      if (connectExpired()) return;
      const published=this.bindingStillPublished();
      // A replaced binding can only settle a previously dispatched write.
      if(!published&&!this.pending?.dispatched)return;
      const invalid=(reason:string)=>{
        if(!published)return;
        this.disconnect(reason,undefined,undefined,'message-invalid');this.recoverConnection();
      };
      if (event.data.length > 65536) { invalid('镜像消息超限'); return; }
      let message: any;
      try { message = JSON.parse(event.data); } catch { invalid('镜像消息格式错误'); return; }
      if (!message || typeof message !== 'object' || Array.isArray(message)) { invalid('镜像消息格式错误'); return; }
      const operationReply=message.type==='reply'&&this.pending?.dispatched&&message.id===this.pending.id;
      if(!published&&!(operationReply&&message.runId===boot.runId))return;
      if (message.runId !== boot.runId) { this.disconnect('YMCC 会话已变更，请重新打开侧栏',undefined,undefined,'run-changed'); this.recoverConnection(); return; }
      // Queued state cannot prove a closing link. Keep the existing reply
      // window for dispatched writes and still deliver explicit wallpaper OFF.
      const readyState=socket.readyState;
      const closing=readyState===2||readyState===3;
      if(closing){
        const wallpaperUpdate=message.type==='wallpaper-ready'||message.type==='wallpaper';
        const wallpaperProof=boot.wallpaperProtocol===1&&(message.type==='wallpaper-foreground-hint'||
          message.type==='wallpaper-context-accepted'||(wallpaperUpdate&&message.enabled!==false));
        if(message.type==='snapshot'||wallpaperProof){
          if(!this.pending?.dispatched)this.canSend(socket);
          return;
        }
      }
      if (!closing && published && message.type==='ymcc-language' &&
          (message.lang==='ja'||message.lang==='en'||message.lang==='zh-CN')) this.deps.languageChanged?.(message.lang);
      if (message.type==='ymcc-language') return;
      if (message.type === 'snapshot') {
        if(message.displayOnly===true){
          // Update only the two display fields on the accepted view. No ready
          // proof, deadline cancellation, permission change or hidden pause.
          const current=this.state.snapshot,display=message.snapshot as MirrorSnapshot|undefined;
          if(!this.visible||!current?.ready||!display||display.runId!==current.runId||
             display.revision!==current.revision||display.generation!==current.generation)return;
          const gameSteam=display.gameSteam,program=display.losslessProgram;
          const gameChanged=gameSteam!==current.gameSteam&&validSnapshotGameSteam(current,gameSteam)&&
            JSON.stringify(gameSteam)!==JSON.stringify(current.gameSteam);
          const programChanged=validLosslessProgram(program)&&
            (program.known!==current.losslessProgram?.known||program.running!==current.losslessProgram?.running);
          if(!gameChanged&&!programChanged)return;
          this.publish({snapshot:{...current,gameSteam:gameChanged?gameSteam:current.gameSteam,
            losslessProgram:programChanged?program:current.losslessProgram}},true);
          return;
        }
        // A restored YMCC renderer can briefly resume its prior demand. A hidden
        // sidebar explicitly pauses that business stream while the HUD stays linked.
        if(!this.snapshotWanted()){this.pauseSnapshotDemand('hidden-snapshot');return;}
        const probe=this.probe;
        // A tagged reply belongs to its probe, not a later panel demand.
        if(message.probeId!==undefined&&message.probeId!==probe?.id)return;
        const exactProbe=!!probe&&message.probeId===probe.id;
        const exactAt=exactProbe?this.now():undefined;
        const exactElapsed=exactAt!==undefined&&probe?Math.max(0,exactAt-probe.started):undefined;
        if(exactElapsed!==undefined&&exactElapsed>=connectionProbeTimeoutMs){
          this.expireProbe(exactElapsed,true);
          return;
        }
        // A delayed timer callback does not extend the current read lease.
        if(this.snapshotDeadline && this.now()>=this.snapshotDeadline.expiresAt){
          this.expireSnapshotDeadline();
          return;
        }
        let snap = message.snapshot as MirrorSnapshot;
        if (!validSnapshot(snap, boot.runId)) { this.disconnect('镜像身份无效',undefined,undefined,'message-invalid'); this.recoverConnection(); return; }
        const provenance=snap.provenance?.kind;
        const awaitingNative=provenance==='unconfirmed'||(!snap.ready&&provenance!=='ymcc-native');
        // Capture the correlated receipt before publishing to synchronous subscribers.
        // A delayed timeout callback must not extend the probe lease.
        const nativeFollowup=!!probe?.awaitingNative&&message.probeId===undefined&&provenance==='ymcc-native';
        const probeElapsed=exactElapsed??(probe&&nativeFollowup?Math.max(0,this.now()-probe.started):undefined);
        const currentSnapshot=this.state.snapshot;
        const firstNativeReply=provenance==='ymcc-native'&&this.verifiedRun!==snap.runId;
        const hadFailedOpening=this.failedOpeningRun===snap.runId;
        // Register the deferred receipt before publishing it. A synchronous
        // observer can deliver the native follow-up on this same call stack.
        if(probe&&exactProbe&&awaitingNative)probe.awaitingNative=true;
        // Reopening drops the view, not the current probe's deferred reply.
        if(!currentSnapshot&&snap.revision<acceptedRevision)return;
        if (currentSnapshot && snap.revision < currentSnapshot.revision) {
          // The exact reply can establish transport proof. Report readiness
          // only for the same native producer, generation and game.
          if(probe&&exactProbe){
            if(provenance==='ymcc-native'){
              this.finishProbe(snap,undefined,probeElapsed,exactAt);
              this.reportSnapshotReceipt(epoch,socket,currentSnapshot,firstNativeReply||hadFailedOpening||!!probe.firstNative);
            }else if(provenance==='unconfirmed'&&probe.deferredCopy?.revision===snap.revision&&probe.deferredCopy.ready===snap.ready&&
                probe.deferredCopy.generation===snap.generation&&probe.deferredCopy.identity===snap.game?.identity&&
                currentSnapshot.provenance?.kind==='ymcc-native'&&currentSnapshot.generation===snap.generation&&
                currentSnapshot.game?.identity===snap.game?.identity){
              // The ordinary copy arrived before this nonce and was followed
              // by native state. It isn't a tagged native reply for wallpaper.
              this.finishProbe(currentSnapshot,undefined,probeElapsed);
              this.reportSnapshotReceipt(epoch,socket,currentSnapshot,hadFailedOpening||!!probe.firstNative);
            }
          }
          return;
        }
        // Hiding the view does not make a cached deferred copy fresh.
        // Settings may already be ready while the renderer awaits native ownership.
        if(probe?.dispatched&&message.probeId===undefined&&provenance==='unconfirmed'&&
           snap.revision>acceptedRevision)
          probe.deferredCopy={revision:snap.revision,generation:snap.generation,identity:snap.game?.identity,ready:snap.ready};
        acceptedRevision=snap.revision;
        if(message.lang==='ja'||message.lang==='en'||message.lang==='zh-CN') this.deps.languageChanged?.(message.lang);
        if(!validSnapshotGameSteam(snap,snap.gameSteam)){snap={...snap};delete snap.gameSteam;}
        if((exactProbe||probe?.dispatched)&&this.listeners.size&&provenance==='ymcc-native'&&currentSnapshot?.revision===snap.revision&&
           sameReadyTarget(snap,currentSnapshot)&&sameProbePayload(snap,currentSnapshot))snap=currentSnapshot;
        // Connection proof and business readiness have different owners. A
        // native ready:false reply still proves this authenticated connection;
        // controls keep using snapshot.ready and never gain write authority here.
        if(firstNativeReply&&probe)probe.firstNative=true;
        if(snap.provenance?.kind==='ymcc-native')this.verifiedRun=snap.runId;
        if (this.connectDeadline !== null) { this.deps.cancel(this.connectDeadline.timer); this.connectDeadline = null; }
        this.clearSnapshotDeadline();
        if(this.operationError && (this.operationError.runId!==snap.runId || this.operationError.generation!==snap.generation || this.operationError.identity!==(snap.game?.identity??'') ||
            (this.operationError.performancePower && !samePerformancePower(this.operationError.performancePower,snap))))this.operationError=null;
        if(this.connectedAt===null)this.connectedAt=this.now();

        // Render notifications can synchronously replace the binding or start
        // another read on this same socket. Only the probe present when this
        // message arrived may consume it; an old stack cannot certify new work.
        const keepPendingNotice = this.pending && this.state.busy && sameWriteView(this.pending,snap);
        this.publish({ connected: true, snapshot: snap, notice: keepPendingNotice ? this.state.notice : this.operationError?.notice ?? snap.notice ?? '' });
        if(this.disposed||epoch!==this.epoch||this.socket!==socket||!this.bindingStillPublished())return;
        // Deferred replies can be followed by an untagged native push. An
        // explicit different nonce still belongs to a different request.
        let notify=firstNativeReply&&!probe;
        if(probe&&this.probe===probe&&probeElapsed!==undefined){
          // The renderer may finish reading settings before native attach
          // confirms their origin. Hold the same lease and deadline so the
          // confirmation can still reach us, even when those settings are ready.
          if(probeElapsed>=connectionProbeTimeoutMs)this.finishProbe(undefined,connectionProbeTimeoutNotice,probeElapsed);
          else if(!awaitingNative){
            // A nested response can already have settled this probe during
            // publish. Only the response that actually finishes it may notify.
            notify=provenance==='ymcc-native'&&(hadFailedOpening||!!probe.firstNative);
            this.finishProbe(snap,undefined,probeElapsed,exactAt);
          }
        }
        this.reportSnapshotReceipt(epoch,socket,snap,notify);
      } else if((message.type==='hud'||message.type==='hud-ready')&&this.passiveConsumers.has('hud')&&boot.hudProtocol===1){
        // A HUD-only preference notification still rehydrates HUD status, but
        // only peer attachment (including older unmarked hellos) refreshes demand.
        if(message.type==='hud-ready'&&!(message.protocol===1&&message.snapshotRefresh===false)){
          if(this.snapshotWanted())this.requestSnapshot(socket,boot.runId,'hud-peer-ready');else this.pauseSnapshotDemand('hud-peer-ready');
        }
        for(const listener of this.extraListeners){try{listener(message);}catch{}}
      } else if(message.type==='wallpaper-foreground-hint'&&boot.wallpaperProtocol===1){
        // An existing authenticated connection can prompt a local recheck even
        // while wallpaper has no demand. This is not Ready or a context ACK.
        for(const listener of this.extraListeners){try{listener(message);}catch{}}
      } else if((message.type==='wallpaper-context-accepted'||message.type==='wallpaper'||message.type==='wallpaper-ready')&&boot.wallpaperProtocol===1){
        // Reject malformed ordering before acknowledging the request or switching
        // renderer owners. Legacy hosts can omit these fields.
        if(message.type!=='wallpaper-context-accepted'&&message.stateRevision!==undefined&&
           (!Number.isSafeInteger(message.stateRevision)||message.stateRevision<=0))return;
        if(message.type==='wallpaper-ready'&&message.resumeGeneration!==undefined&&
           (!Number.isSafeInteger(message.resumeGeneration)||message.resumeGeneration<=0))return;
        // A dormant page may see revocation or an unscoped host announcement.
        // The latter is only an owner signal; the page must not apply Ready yet.
        if(!this.passiveConsumers.has('wallpaper')&&!(message.type==='wallpaper-ready'&&message.foreground!==true&&
           message.stateRevision!==undefined&&
           (message.enabled===false||message.enabled===true&&message.contextSeq===undefined&&typeof message.stateOwner==='string'&&message.stateOwner.length>0)))return;
        const pending=this.wallpaperDeadline;
        const transportReceipt=message.type==='wallpaper-context-accepted';
        if(!closing&&pending?.socket===socket&&pending.runId===boot.runId&&message.contextSeq===pending.seq&&
           (transportReceipt?message.appId===pending.appId:typeof message.enabled==='boolean'&&(message.appId===undefined||message.appId===pending.appId))){
          if(this.now()>=pending.expiresAt){pending.expire();return;}
          if(pending.retried&&this.retryingWallpaper?.socket===socket)this.retryingWallpaper.acknowledged=true;
          this.clearWallpaperDeadline();
        }
        // A transport receipt is neither a readiness update nor a frame.
        if(transportReceipt)return;
        for(const listener of this.extraListeners){try{listener(message);}catch{}}
      } else if(message.type==='ymcc-controls'&&this.passiveConsumers.has(this.controlsChannel(message.kind))&&boot.controlsProtocol===1){
        for(const listener of this.extraListeners){try{listener(message);}catch{}}
      } else if((message.type==='ymcc-updater'||message.type==='ymcc-updater-result'||message.type==='ymcc-updater-ready')&&this.passiveConsumers.has('updater')&&boot.updaterProtocol===1){
        for(const listener of this.extraListeners){try{listener(message);}catch{}}
      } else if (operationReply && this.pending) {
        if(this.now()>=this.pending.expiresAt){this.pending.expire();return;}
        // JSON truthiness must not turn a malformed failure into a success or
        // place objects in the React notice. Optional null text remains absent.
        if (typeof message.ok !== 'boolean' || (message.notice != null && typeof message.notice !== 'string') ||
            (message.error != null && typeof message.error !== 'string')) { invalid('镜像操作回执格式错误；结果未确认，不自动重放'); return; }
        const pending = this.pending; this.pending = null; this.deps.cancel(pending.timer);
        const error=message.ok?null:(message.error??'操作失败');
        const snapshot=this.state.snapshot;
        // Settle the original caller, but do not publish its notice on a different game.
        const current=sameWriteView(pending,snapshot);
        const unconfirmed=error??(pending.gameTarget?.frame && message.result?.pending===true ? message.notice : null);
        this.operationError=current&&unconfirmed&&snapshot?{notice:unconfirmed,runId:boot.runId,generation:snapshot.generation,identity:snapshot.game?.identity??'',performancePower:pending.performancePower}:null;
        this.publish(current?{busy:false,notice:message.ok?(message.notice??''):error}:{busy:false});
        if (message.ok) pending.resolve(message.result); else pending.reject(new Error(message.error ?? '操作失败'));
        if(pending.tdp){
          const result=message.result;
          this.noteTdp(pending.tdp,!message.ok?'owner-unconfirmed':result?.saved===true&&result.applied===true&&result.pending===false?'write-ack':
            result?.saved===true&&result.applied===false&&result.pending===true?'saved-unconfirmed':'unknown-receipt');
        }
        if(epoch===this.epoch){this.resumeDeferredOpening(epoch);if(epoch===this.epoch)this.syncSnapshotDemand(true);}
      }
    });
    let lost = false,closeSource:DisconnectSource='socket-closed';
    const closed = () => {
      if (epoch !== this.epoch || lost) return;
      lost = true;
      if(this.reconcilePublishedBinding())return;
      this.disconnect('连接已中断','连接中断；不自动重放设置操作',undefined,closeSource);
      this.recoverConnection();
    };
    socket.addEventListener('close', closed);
    socket.addEventListener('error', () => {
      if(epoch!==this.epoch||lost)return;
      closeSource='socket-error';
      try{socket.close();}catch{}
      closed(); // Some failed transports never deliver a separate close event.
    });
    this.connectDeadline=pending;
    pending.timer=this.deps.schedule(expireConnect,connectTimeoutMs);
  }
  mutate(command: MirrorCommand, args: Record<string, unknown>, expected?: MirrorCommandExpectation): Promise<unknown> {
    const snap = this.state.snapshot;
    const independentFan = (command === 'fan.setEnabled' || command === 'fan.setPreset' || command === 'fan.setChoice')
      && snap?.actions?.fan === true && snap.fan.canToggle === true;
    if (!this.snapshotWanted() || !this.state.connected || !this.socket || !snap || (!snap.ready && !independentFan) || this.pending) return Promise.reject(new Error('当前不可操作'));
    if (expected && (expected.runId !== snap.runId || expected.generation !== snap.generation || expected.revision !== snap.revision ||
      ((command === 'game.setField' || command === 'frame.setField' || command === 'performance.setControls') && expected.game?.identity !== snap.game?.identity))) {
      this.publish({ notice: '调节时状态已变化，请确认当前游戏后重试' });
      return Promise.reject(new Error('调节快照已变化'));
    }
    if (command === 'game.setField' && !snap.game) return Promise.reject(new Error('尚未确认当前游戏'));
    if (snap.actions && (command === 'audioOptimization.setEnabled' ? !snap.actions.audioOptimization : command === 'performance.setControls' ? !snap.actions.performance : command === 'game.setField' ? !snap.actions.game : command === 'frame.setField' ? !snap.actions.frames : command === 'touchpad.setField' ? !snap.actions.touchpads : command === 'global.setField' ? !snap.actions.global : command === 'monitor.setEnabled' ? !snap.actions.monitor : !snap.actions.fan)) return Promise.reject(new Error('该镜像操作尚不可用'));
    if(command==='game.setField'&&args.field==='profile'){
      const profile=snap.game?.fields.profile;
      if(Object.keys(args).length!==2||!['dedicated','global','restore'].includes(args.value as string)||!profile?.supported||!profile.sourceRevision||
        (args.value==='restore'&&(profile.value!=='global'||profile.inherited!==false)))return Promise.reject(new Error('当前游戏专属配置暂不可修改'));
    }
    if(command === 'game.setField' && args.field === 'trainer' && (Object.keys(args).length!==2 || args.value!=='open' || !snap.trainer?.available || snap.trainer.pending))return Promise.reject(new Error('未找到修改器'));
    if(command === 'audioOptimization.setEnabled'&&(!snap.actions?.audioOptimization||!snap.audioOptimization?.known||Object.keys(args).length!==1||typeof args.enabled!=='boolean'))return Promise.reject(new Error('音质优化状态待确认'));
    if(command === 'monitor.setEnabled' && (!snap.monitor || !snap.actions?.monitor || Object.keys(args).length!==1 || typeof args.enabled!=='boolean'))return Promise.reject(new Error('监控总开关当前不可用'));
    if(command==='performance.setControls'&&(!snap.performance||!snap.actions?.performance||Object.keys(args).length!==1||!performancePatchAllowed(args.patch as Record<string,unknown>,snap.performance)))return Promise.reject(new Error('性能调度当前不可修改'));
    if((command==='game.setField'||command==='global.setField')&&(['padPersona','gyroEnabled','gyroPreset'].includes(String(args.field))||String(args.field).startsWith('gyro.'))&&snap.virtualController?.locked)return Promise.reject(new Error('手柄切换处理中，请稍候'));
    const speedRequest = command === 'game.setField' && args.field === 'speedFactor';
    const transport=this.socket,transportEpoch=this.epoch,transportBinding=this.binding;
    const unsent='连接已中断；本次操作未发送，请重连后重试';
    if(!this.bindingStillPublished()||!this.canSend(transport,unsent))return Promise.reject(new Error(unsent));
    this.operationError=null;
    const ownsTransport=()=>!this.disposed&&this.socket===transport&&this.epoch===transportEpoch&&this.binding===transportBinding;
    const sequence = ++this.sequence;
    const id = `${this.deps.clientId}:${sequence}`;
    const request = { command, args: structuredClone(args), id, clientId:this.deps.clientId, sequence, runId: snap.runId, generation: snap.generation,
      revision: snap.revision, identity: command === 'game.setField' ? snap.game!.identity : (command === 'frame.setField'||command === 'performance.setControls') ? snap.game?.identity??'' : command === 'global.setField' ? '' : undefined };
    return new Promise((resolve, reject) => {
      // A frame edit may need exclusion reconciliation (10 s) followed by the
      // profile helper (4 s). Do not treat a slow receipt as a retry instruction.
      const timeoutMs=command==='audioOptimization.setEnabled'?40000:speedRequest ? 2000 : (command === 'game.setField' && args.field === 'losslessScaling' || command === 'monitor.setEnabled') ? (command === 'monitor.setEnabled' ? 30000 : 18000) : (command==='performance.setControls'||command==='game.setField'&&args.field==='profile')?15000:command==='frame.setField'?18000:4000;
      const expiresAt=this.now()+timeoutMs;
      const expire=()=>{
        if (this.pending?.id !== id) return;
        const expired=this.pending,current=this.state.snapshot;
        this.pending = null;
        this.deps.cancel(expired.timer);
        // A newer native Ready view does not settle this old write. Keep the
        // view, though: the host already refreshes current demand on owner settlement.
        const origin = expired.performancePower;
        const newerPower = origin && current && (current.generation > origin.generation ||
          (current.generation === origin.generation && origin.performancePowerRevision !== undefined &&
            current.performancePowerRevision !== undefined && current.performancePowerRevision > origin.performancePowerRevision));
        const newerGame=expired.gameTarget && current && current.revision>snap.revision &&
          current.generation>=snap.generation && current.game?.identity!==expired.gameTarget.identity;
        if ((newerPower||newerGame) && current?.ready && current.provenance?.kind === 'ymcc-native') {
          this.publish({busy:false});
        }else{
          const retained=command==='game.setField'&&args.field==='losslessScaling'?structuredClone(current):null;
          if(retained?.game?.fields.losslessScaling)retained.game.fields.losslessScaling={...retained.game.fields.losslessScaling,value:'unknown',supported:false};
          this.publish({ busy: false, snapshot:retained, notice: speedRequest ? '游戏变速结果未确认（等待已达 2 秒）；正在重新读取状态，不自动重试' : '结果未确认；正在重新读取状态，不重发操作' });
          // Share only a dispatched QAM read. Slow Steam observation can
          // expire the probe before send; keep the original fallback then.
          const canShare=this.openingDeferred&&!this.openingProbe&&!this.probe;
          const view=this.state.snapshot;
          if(canShare&&ownsTransport())this.resumeDeferredOpening(transportEpoch);
          const shared=canShare&&(this.probe?.dispatched||this.state.snapshot!==view);
          try {
            if(!shared&&ownsTransport()&&this.snapshotWanted()&&!this.pending)
              this.requestSnapshot(transport,snap.runId,'operation-timeout');
          } catch {} // A read failure must not prevent settling the expired write.
        }
        reject(new Error('操作结果未确认'));
        if(expired.tdp)this.noteTdp(expired.tdp,'reply-timeout');
        if(ownsTransport()){
          this.resumeDeferredOpening(transportEpoch);
          if(ownsTransport())this.syncSnapshotDemand(true);
        }
      };
      const timer=this.deps.schedule(expire,timeoutMs);
      const ownedPending:NonNullable<MirrorClient['pending']>={
        id,timer,expiresAt,expire,resolve,reject,
        performancePower:command==='performance.setControls'?{generation:snap.generation,performancePowerRevision:snap.performancePowerRevision}:undefined,
        gameTarget:command==='game.setField'||command==='frame.setField'||command==='performance.setControls'
          ?{generation:snap.generation,identity:snap.game?.identity,frame:command==='frame.setField'}:undefined
      };
      this.pending=ownedPending; this.publish({ busy: true, notice:speedRequest?'游戏变速正在处理，等待执行结果（最多 2 秒）':command==='game.setField'&&args.field==='losslessScaling'?'LosslessScaling 正在处理；等待配置与程序状态确认，最长 15 秒，不自动重复操作':this.state.notice });
      // Busy listeners may synchronously hide Content or replace the broker.
      // Fence both the first send and later failure/timeout work to this lease.
      if(this.pending!==ownedPending||!ownsTransport()||!this.bindingStillPublished()){
        if(this.pending===ownedPending&&ownsTransport())this.rejectUnsentBinding('连接已变化，本次操作未发送');
        return;
      }
      let tdp:PendingTdp|undefined;
      if(this.deps.tdpActionSettled&&command==='performance.setControls'&&Object.prototype.hasOwnProperty.call(request.args.patch,'tdp')){
        // Capture the current connection's age before sending; a disconnect
        // or later connection cannot change the terminal diagnostic.
        const started=this.startupClock();
        const age=started!==null&&this.connectedAt!==null?started-this.connectedAt:NaN;
        tdp={generation:snap.generation,started,
          connectedAgeAtSendMs:Number.isFinite(age)&&age>=0?Math.min(3600000,Math.round(age)):null};
      }
      try {
        const payload=JSON.stringify(request);
        if(this.pending!==ownedPending||!ownsTransport())return;
        if(!this.bindingStillPublished()){
          if(this.pending===ownedPending&&ownsTransport())this.rejectUnsentBinding(unsent);
          return;
        }
        if(!this.canSend(transport,unsent))return;
        // Busy subscribers can synchronously switch games on the same socket.
        // A cancelled unsent write must release an opening deferred behind it.
        if(this.pending!==ownedPending||!ownsTransport())return;
        if(!sameWriteView(ownedPending,this.state.snapshot)){
          this.pending=null;
          this.deps.cancel(timer);
          reject(new Error('游戏或电源状态已变化，本次操作未发送'));
          this.publish({busy:false});
          this.resumeDeferredOpening(transportEpoch);
          if(ownsTransport())this.syncSnapshotDemand(true);
          return;
        }
        if(tdp)ownedPending.tdp=tdp;
        ownedPending.dispatched=true;
        transport.send(payload);
      }
      catch {
        if(this.pending!==ownedPending||!ownsTransport())return;
        this.disconnect('发送失败，结果未确认；正在重新连接',undefined,undefined,'send-failed'); this.recoverConnection();
      }
    });
  }
  dispose(source:'plugin-disposed'|'plugin-pagehide'|'plugin-initialization-failed'='plugin-disposed') { this.disposed = true; for(const waiter of this.bootstrapWaiters.values())waiter.active=false;this.bootstrapWaiters.clear(); this.visibleOwners.clear(); this.intentOwners.clear(); this.visible = false; this.passive = false; this.passiveConsumers.clear(); this.disconnect('插件已卸载',undefined,undefined,source); this.listeners.clear(); this.performanceIntentListeners.clear(); this.fanIntentListeners.clear(); this.connectionListeners.clear(); this.extraListeners.clear(); }
}
