import {wallpaperPowerBlocked,wallpaperPowerReason,subscribeWallpaperPowerChanged,captureWallpaperPower,wallpaperPowerCurrent} from './wallpaperPowerPolicy';
import {gameMediaDownloads,backgroundDownloadEnabled} from './gameMediaDownloads';
import {invoke,on,IpcPostError,IpcRemoteError,IpcTimeoutError,isNativeRuntime} from './ipc';
import {steamUi,type SteamUiState} from './steamUi';
import {STEAM_AUTOMATIC_READ_GAP_MS} from './steamReadBudget';
import {getPolicyGame,isPolicyGameCurrent,subscribePolicyGameReadiness,subscribePolicyGameStatus,refreshPolicyGameStrict} from './gamePolicyTarget';
import {GameMediaPreparationPolicy} from './gameMediaPreparationPolicy';
import {captureSharedPowerPublicationPermit,getSharedPowerLifecycle,onSharedPowerLifecycle,isSharedPowerLifecycleAdmitted,sharedPowerOperationKey,sharedPowerPublicationKey,sharedPowerWriteScope} from './powerLifecycleState';
import {onPowerSourceNotification} from './powerSource';
import {getUiSetting,refreshUiScopedSwitch,setUiScopedSwitch,uiSettingsLoaded} from './uiSettings';
import {requestSteamHttp,type SteamRequestPower} from './steamHttp';
import {parseHlsAsset} from './steamMediaPlaylist';
import {installedSteamWallpaperTargets,steamWallpaperCandidates,normalizeSteamMediaUrl,resolveSteamWallpaperIdentity,type WallpaperTarget} from './steamMediaSource';
export interface GameMediaAsset {id:string;revision:string;kind:'video'|'image';mime:string;extension:string;bytes:number;qualityPolicy?:number;targetHeight?:number;selectedHeight?:number;reducedPlayback?:true;}
export interface GameMediaEntry {key:string;appId?:number;name?:string;executable?:string;bindingRevision:number;status:string;ready?:boolean;asset?:GameMediaAsset;url?:string;localUrl?:string;manual?:boolean;deleted?:boolean;refreshRequested?:boolean;retryAt?:number;leaseUntil?:number;taskId?:string;acquired?:boolean;error?:string;identityVerified?:boolean;wallpaperMode?:'static'|'dynamic';assets?:{static?:GameMediaAsset;dynamic?:GameMediaAsset};staticReady?:boolean;dynamicReady?:boolean;taskSlots?:string[];demandConsumer?:string;videoUnavailableUntil?:number;staticUnavailableUntil?:number;manualSlots?:Record<string,boolean>;deletedSlots?:Record<string,boolean>;playback?:{start:number;end:number;fit:'cover'|'contain';startMode?:'random'|'from-start'};currentGameWallpaperFallback?:true;}
export interface GameMediaEntry { staticLocalUrl?:string }
export interface GameMediaEntry {wallpaper30Limited?:true;wallpaperPlaybackStamp?:string;}
type MediaPairState=Pick<GameMediaEntry,'staticReady'|'dynamicReady'|'deletedSlots'|'manualSlots'|'staticUnavailableUntil'|'videoUnavailableUntil'>;
type MediaRefreshEntry=MediaPairState&Pick<GameMediaEntry,'key'|'bindingRevision'|'wallpaperPlaybackStamp'|'ready'|'deleted'|'executable'|
  'refreshRequested'|'demandConsumer'|'status'|'leaseUntil'|'retryAt'|'appId'|'name'|'identityVerified'>;
export function gameMediaPairComplete(entry:MediaPairState,now=Date.now()){return ['static','dynamic'].every(slot=>entry[slot==='static'?'staticReady':'dynamicReady']||entry.deletedSlots?.[slot]||entry.manualSlots?.[slot]||Number(slot==='static'?entry.staticUnavailableUntil:entry.videoUnavailableUntil)>now);}
export function hasWallpaperBinding(entry:GameMediaEntry|null|undefined){return !!entry&&!entry.deleted&&(entry.ready===true||entry.wallpaper30Limited===true&&entry.dynamicReady===true);}
export function wallpaperSourcePriority(target:Partial<WallpaperTarget>){const tier=target.sourceTier??3;return tier<2?tier:target.catalogSource==='steam-shortcut'?2:tier===2?3:4;}
export function wallpaperTargetKey(target:Partial<WallpaperTarget>){return target.appId&&target.appId>0?'steam-'+target.appId:'exe-'+String(target.executable||'').replace(/\//g,'\\').toLowerCase();}
export interface SteamMediaDemand {demandConsumer:'steam';demandEpoch:string;demandRevision:number;current?:()=>boolean;}
export function steamMediaDemandCurrent(value:SteamMediaDemand|undefined){return !!value&&value.demandConsumer==='steam'&&typeof value.demandEpoch==='string'&&!!value.demandEpoch&&new TextEncoder().encode(value.demandEpoch).length<=128&&Number.isSafeInteger(value.demandRevision)&&value.demandRevision>=0&&(value.current?.()??true);}
function steamMediaDemandFields(value:SteamMediaDemand|undefined){return value?{demandConsumer:'steam' as const,demandEpoch:value.demandEpoch,demandRevision:value.demandRevision}:{};}
interface Job {powerScope:ReturnType<typeof sharedPowerWriteScope>;powerPublicationRevision?:number;powerKey:ReturnType<typeof sharedPowerOperationKey>;demand?:SteamMediaDemand;target:WallpaperTarget;consumer:string;priority:boolean;resolve:(entry:GameMediaEntry)=>void;reject:(error:unknown)=>void;promise:Promise<GameMediaEntry>;}
interface SnapshotRecovery {target:WallpaperTarget;consumer:'ymcc'|'library';current:()=>boolean;}
interface NativeAdmission {target:WallpaperTarget;cached:GameMediaEntry;powerScope:NonNullable<ReturnType<typeof sharedPowerWriteScope>>;powerKey:string;}
// Bound the wait for other replies after the first target is ready to submit.
const SNAPSHOT_ADMISSION_WINDOW_MS=40;
// Wire bits; keep in order with wallpaper-inventory diagnostics on the native side.
const enum InventoryOrigin {
  LibraryNotice=1<<0, PageHint=1<<1, Manual=1<<2, Enabled=1<<3, PowerRecovery=1<<4,
  SteamProcess=1<<5, SteamAccount=1<<6, SteamDocument=1<<7, SteamMode=1<<8, SteamRevalidated=1<<9,
}
export interface MediaPorts {workAllowed:()=>boolean;nativeBackground:boolean;invoke:typeof invoke;enabled:()=>boolean;now:()=>number;candidates:typeof steamWallpaperCandidates;request:typeof requestSteamHttp;installed:typeof installedSteamWallpaperTargets;backgroundEnabled:()=>boolean;schedule:typeof setTimeout;cancel:typeof clearTimeout;}
export class SharedGameMedia {
  private port:MediaPorts;
  constructor(overrides:Partial<MediaPorts>={}){this.port={workAllowed:()=>!wallpaperPowerBlocked(),invoke,nativeBackground:true,enabled:steamWallpaperPlaybackAllowed,now:Date.now,candidates:steamWallpaperCandidates,request:requestSteamHttp,installed:installedSteamWallpaperTargets,backgroundEnabled:backgroundDownloadEnabled,schedule:(...args:Parameters<typeof setTimeout>)=>globalThis.setTimeout(...args),cancel:(timer:ReturnType<typeof setTimeout>)=>globalThis.clearTimeout(timer),...overrides};}
  private workEpoch=0;private powerBlocked=false;private sharedPowerAdmitted=true;
  private powerWork=new AbortController();
  private lookupPower=new AbortController();
  private workAllowed(){return this.sharedPowerAdmitted&&this.port.workAllowed();}
  private workCurrent(epoch:number){return !this.stopped&&this.workAllowed()&&epoch===this.workEpoch;}
  private jobs=new Map<string,Job>();private queue:string[]=[];private runningEpoch:number|null=null;private stopped=false;
  private nativeAdmissions=new Map<string,Promise<void>>();
  private lookupFlights=new Map<string,{promise:Promise<GameMediaEntry>;demand?:SteamMediaDemand}>();
  private preparationState={backgroundBlocked:false,storageBlocked:false,reason:''};
  setPreparationState(state:Partial<typeof this.preparationState>){const next={...this.preparationState,...state};if(next.backgroundBlocked===this.preparationState.backgroundBlocked&&next.storageBlocked===this.preparationState.storageBlocked&&next.reason===this.preparationState.reason)return;this.preparationState=next;this.changed('policy');void this.drain();}
  private listeners=new Set<(reason:string,key?:string)=>void>();private nextRetry:ReturnType<typeof setTimeout>|null=null;private retryAt=0;
  subscribe(listener:(reason:string,key?:string)=>void){this.listeners.add(listener);return()=>{this.listeners.delete(listener);};}
  invalidateLookups(){this.lookupFlights.clear();}
  retirePowerLookups(cancel=abortMediaWork){
    const old=this.lookupPower;
    this.lookupPower=new AbortController();
    this.invalidateLookups();
    cancel(old);
  }
  changed(reason='asset',key?:string){this.invalidateLookups();for(const listener of this.listeners)try{listener(reason,key);}catch{}}
  async playbackFailed(entry:{key:string;assetId:string;bindingRevision:number;kind?:string;shortcutTarget?:{appId:number;executable:string}},demand?:SteamMediaDemand,originalPermit?:NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>){
    if(!this.workAllowed())throw Error('wallpaper-power-paused');
    if(demand&&!steamMediaDemandCurrent(demand))throw Error('steam-demand-withdrawn');
    if(this.stopped)throw Error('media-owner-stopped');
    const epoch=this.workEpoch;
    const permit=originalPermit??captureSharedPowerPublicationPermit();
    if(!permit?.current())throw Error('wallpaper-power-paused');
    const failed=await this.port.invoke<GameMediaEntry&{mediaDeliveryRetired?:true}>('gameMedia.edit',{
      key:entry.key,assetId:entry.assetId,bindingRevision:entry.bindingRevision,
      slot:entry.kind==='image'?'static':'dynamic',action:'playback-failed',...permit.wire,
      ...(entry.shortcutTarget?{shortcutTarget:entry.shortcutTarget}:{}),...steamMediaDemandFields(demand),
    },{timeoutMs:5000,signal:this.powerWork.signal});
    if(failed.mediaDeliveryRetired||!this.workCurrent(epoch)||!permit.current())throw Error('wallpaper-power-paused');
    if(!demand||steamMediaDemandCurrent(demand)){if(failed.retryAt)this.armRetry(failed.retryAt);this.changed('asset',failed.key);}return failed;
  }
  // Retained as an inert compatibility entry for old callers. No IPC or I/O.
  async prewarm(_targets:WallpaperTarget[]):Promise<GameMediaEntry[]>{return [];}
  automaticPreparationEnabled(){return !this.port.nativeBackground||this.port.backgroundEnabled();}
  lookup(target:Partial<WallpaperTarget>&{key?:string;currentGameWallpaper?:true;localWallpaperDelivery?:true;wallpaperPlayback?:true;wallpaperPlaybackFallback?:{assetId:string;bindingRevision:number}},demand?:SteamMediaDemand):Promise<GameMediaEntry>{
    if(this.stopped)return Promise.reject(Error('media-owner-stopped'));
    if(!this.workAllowed())return Promise.reject(Error('wallpaper-power-paused'));
    const workEpoch=this.workEpoch;
    const signal=this.lookupPower.signal;
    if(demand&&!steamMediaDemandCurrent(demand))return Promise.reject(Error('steam-demand-withdrawn'));
    const power=getSharedPowerLifecycle(),scope=sharedPowerWriteScope(power),scopeKey=sharedPowerOperationKey(power);
    if(power?.scopeReadbackPending||(!scope&&(isNativeRuntime===true||power)))return Promise.reject(Error('media-lookup-power-revoked'));
    const powerCurrent=()=>{
      const live=getSharedPowerLifecycle();
      return live===null?isNativeRuntime!==true&&scopeKey===undefined:!!scopeKey&&!live.scopeReadbackPending&&sharedPowerOperationKey(live)===scopeKey;
    };
    const args={...target,...steamMediaDemandFields(demand),...(scope?{powerScope:scope}:{})};
    const signature=JSON.stringify([scopeKey,Object.fromEntries(Object.keys(args).sort().map(key=>[key,args[key as keyof typeof args]]))]);
    let flight=this.lookupFlights.get(signature);
    // A reselected card can have the same wire ticket as a retired selection.
    if(flight?.demand?.current?.()===false){this.lookupFlights.delete(signature);flight=undefined;}
    if(!flight){
      let resolve!:(entry:GameMediaEntry)=>void,reject!:(error:unknown)=>void;
      const promise=new Promise<GameMediaEntry>((yes,no)=>{resolve=yes;reject=no;});
      const owned=flight={promise,demand};
      // Share only overlapping reads. No settled entry or persistent freshness cache.
      if(this.lookupFlights.size<64)this.lookupFlights.set(signature,owned);
      // A read can retire locally without waiting for transport settlement.
      const retire=()=>reject(Error(this.stopped?'media-owner-stopped':!this.workCurrent(workEpoch)?'wallpaper-power-paused':'media-lookup-power-revoked'));
      signal.addEventListener('abort',retire,{once:true});
      const release=()=>{
        signal.removeEventListener('abort',retire);
        if(this.lookupFlights.get(signature)===owned)this.lookupFlights.delete(signature);
      };
      void promise.then(release,release);
      if(signal.aborted)retire();
      else try{void Promise.resolve(this.port.invoke<GameMediaEntry>('gameMedia.resolve',args,{timeoutMs:12000,signal})).then(resolve,reject);}catch(error){reject(error);}
    }
    return flight.promise.then(entry=>{
      if(this.stopped)throw Error('media-owner-stopped');
      if(!this.workCurrent(workEpoch))throw Error('wallpaper-power-paused');
      if(signal!==this.lookupPower.signal||!powerCurrent())throw Error('media-lookup-power-revoked');
      if(demand&&!steamMediaDemandCurrent(demand))throw Error('steam-demand-withdrawn');
      // IPC returns JSON values. Each consumer retains its own mutable result.
      return JSON.parse(JSON.stringify(entry)) as GameMediaEntry;
    });
  }
  async ensure(target:WallpaperTarget,consumer:'ymcc'|'steam'|'library',priority=false,completePair=false,demand?:SteamMediaDemand,collect?:(admission:NativeAdmission)=>void):Promise<GameMediaEntry>{
    if(this.stopped||!this.workAllowed())return {key:wallpaperTargetKey(target),bindingRevision:0,status:'consumer-inactive',ready:false,acquired:false};
    if(consumer==='steam'&&!this.port.enabled())return {key:wallpaperTargetKey(target),bindingRevision:0,status:'consumer-inactive',ready:false,acquired:false};
    if(consumer==='steam'&&!steamMediaDemandCurrent(demand))throw Error('steam-foreground-required');
    if(consumer!=='steam')demand=undefined;
    if(target.executable&&target.appId>0&&target.verified!==true)target={...target,appId:0};
    const workEpoch=this.workEpoch;
    const power=getSharedPowerLifecycle();
    const cached=await this.lookup(consumer==='ymcc'?{...target,localWallpaperDelivery:true}:target,demand);
    if(!this.workCurrent(workEpoch))return {...cached,status:'consumer-inactive',ready:false,acquired:false};
    if(demand&&!steamMediaDemandCurrent(demand))throw Error('steam-demand-withdrawn');
    const paired=gameMediaPairComplete(cached,this.port.now());
    if(cached.deleted||cached.manual&&!completePair&&!cached.refreshRequested||hasWallpaperBinding(cached)&&!cached.refreshRequested&&(!completePair||paired))return cached;
    // All automatic network work uses the stoppable, low-priority library
    // process. Merely showing a current game cannot bypass battery/CPU/boot
    // gates through the renderer's former foreground preparation lane.
    if(this.port.nativeBackground){
      const powerScope=sharedPowerWriteScope(power),powerKey=sharedPowerOperationKey(power);
      if(this.automaticPreparationEnabled()&&!this.stopped&&powerScope&&powerKey&&!power?.scopeReadbackPending){
        const admission={target,cached,powerScope,powerKey};
        if(collect&&consumer!=='steam')collect(admission);
        else await this.admitNative([admission],demand);
      }
      if(!this.workCurrent(workEpoch))return {...cached,status:'consumer-inactive',ready:false,acquired:false};
      return cached;
    }
    if(cached.retryAt&&cached.retryAt>this.port.now()){this.armRetry(cached.retryAt);return cached;}
    const key=wallpaperTargetKey(target);const existing=this.jobs.get(key);if(existing){if(consumer!=='steam'){existing.consumer=consumer;existing.demand=undefined;}else if(existing.consumer==='steam')existing.demand=demand;existing.priority ||= priority;if(target.legacyTarget)existing.target.legacyTarget=target.legacyTarget;if(priority&&this.queue.includes(key)){this.queue=this.queue.filter(id=>id!==key);this.queue.unshift(key);}void this.drain();return existing.promise;}
    let resolve!:(entry:GameMediaEntry)=>void,reject!:(reason:unknown)=>void;
    const promise=new Promise<GameMediaEntry>((yes,no)=>{resolve=yes;reject=no;});
    this.jobs.set(key,{powerScope:sharedPowerWriteScope(power),powerPublicationRevision:power?.publicationRevision,powerKey:sharedPowerOperationKey(power),target,consumer,priority,resolve,reject,promise,demand});if(priority)this.queue.unshift(key);else this.queue.push(key);this.changed('demand');void this.drain();return promise;
  }
  restoreSnapshot(targets:SnapshotRecovery[],signal:AbortSignal,finished:()=>void){
    const epoch=this.workEpoch,powerSignal=this.powerWork.signal;
    const active=()=>!signal.aborted&&this.workCurrent(epoch);
    if(!targets.length||!active()){finished();return;}
    let remaining=targets.length,cancelled=false,timer:ReturnType<typeof setTimeout>|null=null;
    let ready:Array<NativeAdmission&{current:()=>boolean}>=[];
    const clear=()=>{if(timer!==null){this.port.cancel(timer);timer=null;}};
    const detach=()=>{signal.removeEventListener('abort',cancel);powerSignal.removeEventListener('abort',cancel);};
    const cancel=()=>{cancelled=true;clear();ready=[];detach();finished();};
    const flush=()=>{
      clear();const admissions=ready;ready=[];
      if(!active()||!this.automaticPreparationEnabled())return;
      const current=admissions.filter(item=>item.current());
      for(let i=0;i<current.length;i+=10000)void this.admitNative(current.slice(i,i+10000)).catch(()=>{});
    };
    const finish=()=>{if(!cancelled&&!--remaining){detach();flush();finished();}};
    signal.addEventListener('abort',cancel,{once:true});powerSignal.addEventListener('abort',cancel,{once:true});
    for(const {target,consumer,current} of targets){
      void this.ensure(target,consumer,false,true,undefined,admission=>{
        if(!active()||!current())return;
        ready.push({...admission,current});
        if(timer===null&&remaining>1)timer=this.port.schedule(flush,SNAPSHOT_ADMISSION_WINDOW_MS);
      }).then(finish,finish);
    }
  }
  private async admitNative(admissions:NativeAdmission[],demand?:SteamMediaDemand){
    if(demand&&!steamMediaDemandCurrent(demand))throw Error('steam-demand-withdrawn');
    // Only identical in-flight IPC is shared. A new binding or changed target
    // provenance/play record still reaches native admission independently.
    const live=getSharedPowerLifecycle(),liveKey=sharedPowerOperationKey(live);
    if(!liveKey||live?.scopeReadbackPending)return;
    const fields=steamMediaDemandFields(demand),owned=new Map<string,WallpaperTarget>(),waiting=new Set<Promise<void>>();
    let powerScope:NativeAdmission['powerScope']|undefined;
    for(const admission of admissions){
      const {target,cached,powerKey}=admission;
      if(powerKey!==liveKey)continue;
      powerScope=admission.powerScope;
      const signature=JSON.stringify([powerKey,cached.key,cached.bindingRevision,fields,
        Object.fromEntries(Object.keys(target).sort().map(key=>[key,target[key as keyof WallpaperTarget]]))]);
      const pending=this.nativeAdmissions.get(signature);
      if(pending)waiting.add(pending);else owned.set(signature,target);
    }
    if(owned.size&&powerScope){
      const pending=this.port.invoke('gameMedia.background',{targets:[...owned.values()],...fields,replyStatus:false,powerScope},{timeoutMs:30000,signal:this.powerWork.signal}).then(()=>{},error=>{
        // The visible Steam host can re-read the cache after a lost submission.
        // Do not replay bulk inventory or an explicit native refusal.
        if(demand&&(error instanceof IpcPostError||error instanceof IpcTimeoutError))throw error;
      });
      for(const signature of owned.keys())this.nativeAdmissions.set(signature,pending);
      waiting.add(pending);
      const release=()=>{for(const signature of owned.keys())if(this.nativeAdmissions.get(signature)===pending)this.nativeAdmissions.delete(signature);};
      void pending.then(release,release);
    }
    await Promise.all(waiting);
  }
  selectSteamTarget(target:WallpaperTarget|null){
    // An empty drain would broadcast a demand change and invalidate shared lookups.
    if(!this.jobs.size)return;
    const key=target?wallpaperTargetKey(target):'';
    for(const job of this.jobs.values())if(job.consumer==='steam')job.priority=!!target&&(wallpaperTargetKey(job.target)===key||!!target.executable&&!!job.target.executable&&wallpaperTargetKey({executable:target.executable})===wallpaperTargetKey({executable:job.target.executable}));
    void this.drain();
  }
  sharedPowerChanged(admitted:boolean,retire:boolean,cancel=abortMediaWork){this.sharedPowerAdmitted=admitted;this.reconcilePreparation(retire,cancel);}
  reconcilePreparation(retire=false,cancel=abortMediaWork){
    const blocked=!this.workAllowed();
    let old:AbortController|undefined;
    if(retire||blocked!==this.powerBlocked){
      this.powerBlocked=blocked;++this.workEpoch;
      old=this.powerWork;this.powerWork=new AbortController();
      this.runningEpoch=null;this.nativeAdmissions.clear();
    }
    if(blocked||retire){
      if(this.nextRetry!==null)this.port.cancel(this.nextRetry);this.nextRetry=null;this.retryAt=0;
      for(const job of this.jobs.values())job.reject(Error('wallpaper-power-paused'));
      this.jobs.clear();this.queue=[];
    }
    // Return the renderer's waiting slot only after clearing the old jobs.
    if(old){this.retirePowerLookups(cancel);cancel(old);}
    if(!blocked&&!retire)void this.drain();
  }
  // A caller that already checked the deadline must not lose it between clock reads.
  retryWhen(at:number,observedAt=this.port.now()){if(Number.isFinite(at)&&at>observedAt)this.armRetry(at);}
  private armRetry(at:number){if(!this.workAllowed()||this.stopped)return;if(this.nextRetry!==null&&this.retryAt<=at)return;if(this.nextRetry!==null)this.port.cancel(this.nextRetry);this.retryAt=at;const epoch=this.workEpoch;const timer=this.port.schedule(()=>{if(this.nextRetry!==timer)return;this.nextRetry=null;this.retryAt=0;if(this.workCurrent(epoch))this.changed('retry');},Math.max(1000,Math.min(3600000,at-this.port.now())));this.nextRetry=timer;}
  private async plan(url:string,checkPower:()=>void,network:SteamRequestPower):Promise<{source:string;segments?:string[]}>{
    checkPower();
    if(!normalizeSteamMediaUrl(url))throw Error('媒体来源无效');
    if(!/\.m3u8(?:\?|$)/i.test(url))return {source:url};
    let current=url;for(let depth=0;depth<4;depth++){checkPower();const response=await this.port.request(current,network);checkPower();const parsed=parseHlsAsset(response.body,current);if(parsed.segments){if(parsed.segments.some(segment=>!normalizeSteamMediaUrl(segment)))throw Error('媒体分片来源无效');return {source:url,segments:parsed.segments.map(segment=>normalizeSteamMediaUrl(segment)!)};}if(!parsed.variant)break;if(!normalizeSteamMediaUrl(parsed.variant))throw Error('媒体清单来源无效');current=normalizeSteamMediaUrl(parsed.variant)!;}
    throw Error('媒体播放列表层级无效');
  }
  private async prepare(job:Job):Promise<GameMediaEntry>{
    if(!this.workAllowed())throw Error('wallpaper-power-paused');
    const workEpoch=this.workEpoch;
    const {powerScope,powerKey}=job;
    const {signal}=this.powerWork;
    const network={powerScope:powerScope??undefined,signal};
    if(job.consumer==='steam'&&!steamMediaDemandCurrent(job.demand))throw Error('steam-demand-withdrawn');
    const current=()=>{
      const live=getSharedPowerLifecycle();
      return this.workCurrent(workEpoch)&&!live?.scopeReadbackPending&&(!powerKey||sharedPowerOperationKey(live)===powerKey)&&
        (job.consumer!=='steam'||this.port.enabled()&&steamMediaDemandCurrent(job.demand));
    };
    const checkPower=()=>{if(!current())throw Error('wallpaper-power-paused');};
    const retired=(error:unknown)=>!current()||/media-power-(?:superseded|transition)|power policy write scope expired|media-stale-settlement/.test(String(error));
    let pendingLease:{rendererLeaseId:string;appId:number;executable?:string}|undefined;
    const abandon=async()=>{
      const original=pendingLease;pendingLease=undefined;
      if(original)await this.port.invoke('gameMedia.cancel',original,{timeoutMs:5000}).catch(()=>{});
    };
    const lostReceipt=Error('media-lease-receipt-unknown');
    const invokeOwned=<T=unknown>(command:string,args:Record<string,unknown>,options?:{timeoutMs:number})=>{
      checkPower();
      // Mutations can return a new lease or a new binding revision after retirement.
      // Keep these receipts alive for exact cleanup; never use them to restart work.
      const identity=command==='gameMedia.identify';
      const powerPublicationRevision=identity?job.powerPublicationRevision:undefined;
      return this.port.invoke<T>(command,{...args,...steamMediaDemandFields(job.demand),powerScope,
        ...(powerPublicationRevision===undefined?{}:{powerPublicationRevision})},identity?{...options,signal}:options).catch(async error=>{
        if(!identity&&pendingLease&&!(error instanceof IpcRemoteError)){await abandon();throw lostReceipt;}
        throw error;
      });
    };
    type SettlementReceipt=GameMediaEntry&{preparationRetired?:true};
    const checkSettlement=(receipt:SettlementReceipt)=>{
      if(receipt?.preparationRetired)throw Error('media-power-transition');
      checkPower();
    };
    const finish=async (args:Record<string,unknown>)=>{
      checkSettlement(await invokeOwned<SettlementReceipt>('gameMedia.finish',args));
    };
    const cancelLease=async (entry:GameMediaEntry)=>{
      if(entry.taskId&&entry.key&&Number.isSafeInteger(entry.bindingRevision))
        await this.port.invoke('gameMedia.cancel',{key:entry.key,taskId:entry.taskId,bindingRevision:entry.bindingRevision},{timeoutMs:5000}).catch(()=>{});
    };
    const begin=async()=>{
      checkPower();
      const rendererLeaseId=crypto.randomUUID();
      pendingLease={rendererLeaseId,appId:job.target.appId,...(job.target.executable?{executable:job.target.executable}:{})};
      try{
        const offered=await invokeOwned<GameMediaEntry>('gameMedia.begin',{...job.target,demandConsumer:job.consumer,rendererLeaseId,rendererLeaseDeadline:Date.now()+12000},{timeoutMs:12000});
        if(!offered.acquired){pendingLease=undefined;checkPower();return offered;}
        if(!current()){await cancelLease(offered);pendingLease=undefined;checkPower();}
        const claimed=await invokeOwned<boolean>('gameMedia.claim',{key:offered.key,taskId:offered.taskId,bindingRevision:offered.bindingRevision,rendererLeaseId},{timeoutMs:5000});
        if(claimed!==true)throw Error('media-lease-not-claimed');
        checkPower();return offered;
      }catch(error){await abandon();throw error;}
    };
    let lease=await begin();
    if(!lease.acquired){if(lease.leaseUntil)this.armRetry(lease.leaseUntil);return this.lookup(job.target,job.demand);}
    try{
      if(job.target.appId<=0){
        if(!job.target.executable)throw Error('游戏文件身份缺失');
        const identity=await invokeOwned<{appId?:number;name?:string;verified?:boolean}>('gameMedia.identify',{executable:job.target.executable,...steamMediaDemandFields(job.demand)},{timeoutMs:100000});
        if(!identity.verified||!Number.isSafeInteger(identity.appId)||Number(identity.appId)<=0)throw Error('游戏文件身份尚未确认');
        job.target={...job.target,appId:identity.appId!,name:identity.name||job.target.name,verified:true};
        const bound=await invokeOwned<GameMediaEntry>('gameMedia.bind',{...job.target,...steamMediaDemandFields(job.demand)});
        if(bound.taskId===lease.taskId){lease=bound;checkPower();}
        else {
          checkPower();
          await cancelLease(lease);
          const next=await begin();
          if(!next.acquired){checkPower();if(next.leaseUntil)this.armRetry(next.leaseUntil);return this.lookup(job.target,job.demand);}
          lease=next;checkPower();
        }
      }
      if(job.consumer==='steam'&&!this.port.enabled()){await finish({...lease,...steamMediaDemandFields(job.demand)});return this.lookup(job.target,job.demand);}
      if(job.target.legacyTarget&&powerScope&&lease.taskSlots?.includes('dynamic')){
        const migrated=await invokeOwned<GameMediaEntry&{preparationRetired?:true}>('gameMedia.legacy',{...lease,...job.target,...steamMediaDemandFields(job.demand),...job.target.legacyTarget,powerScope}).catch(error=>{if(error===lostReceipt||retired(error)||/stale|conflict/.test(String(error)))throw error;return null;});
        if(migrated?.dynamicReady&&migrated.taskId===lease.taskId)lease=migrated;
        if(migrated?.preparationRetired)throw Error('media-power-transition');
        checkPower();if(migrated?.dynamicReady){this.changed('asset',lease.key);if(!lease.taskSlots?.length){await finish({...lease,...steamMediaDemandFields(job.demand)});checkPower();return this.lookup(job.target,job.demand);}}
      }
      checkPower();
      const media=await this.port.candidates(job.target,network);
      checkPower();
      if(job.consumer==='steam'&&!this.port.enabled()){await finish({...lease,...steamMediaDemandFields(job.demand)});return this.lookup(job.target,job.demand);}const needed=lease.taskSlots||['dynamic'];let last:unknown;const failures:unknown[]=[];
      const install=async (args:Record<string,unknown>)=>{
        const receipt=await invokeOwned<GameMediaEntry&{preparationRetired?:true}>('gameMedia.install',{...lease,...job.target,...steamMediaDemandFields(job.demand),...args,name:media.name},{timeoutMs:135000});
        lease=receipt;
        if(receipt.preparationRetired)throw Error('media-power-transition');
        checkPower();
      };
      if(needed.includes('static')&&media.poster)try{await install({source:media.poster});this.changed('asset',lease.key);}catch(error){if(error===lostReceipt||retired(error)||/stale|conflict/.test(String(error)))throw error;failures.push(error);}
      const video=media.urls.filter(url=>/\.(?:webm|mp4|m3u8)(?:\?|$)/i.test(url));
      let published=!needed.includes('dynamic');
      if(needed.includes('dynamic')&&(job.consumer!=='steam'||this.port.enabled()))for(const source of video.slice(0,4))try{
        checkPower();const plan=await this.plan(source,checkPower,network);await install({...plan,videoQualityPolicy:3});published=true;this.changed('asset',lease.key);break;
      }catch(error){last=error;if(error===lostReceipt||retired(error)||/stale|conflict/.test(String(error)))throw error;}
      if(!published&&video.length&&(job.consumer!=='steam'||this.port.enabled()))failures.push(last||Error('动态素材准备失败'));
      if(failures.length)throw failures[0];
      await finish({...lease,...steamMediaDemandFields(job.demand),videoUnavailable:video.length===0,staticUnavailable:!media.poster});
      checkPower();
      this.changed('asset',lease.key);return this.lookup(job.target,job.demand);
    }catch(error){
      if(error===lostReceipt)throw error;
      if(retired(error)){await cancelLease(lease);throw error;}
      let failed:SettlementReceipt;
      try{failed=await invokeOwned<SettlementReceipt>('gameMedia.fail',{...lease,...steamMediaDemandFields(job.demand),reason:String(error instanceof Error?error.message:error)});}
      catch(settlementError){if(settlementError!==lostReceipt)await cancelLease(lease);throw settlementError;}
      checkSettlement(failed);if(failed.retryAt)this.armRetry(failed.retryAt);else if(/stale|conflict/.test(String(error))&&(job.consumer!=='steam'||this.port.enabled()))this.armRetry(this.port.now()+1000);
      this.changed('asset',failed.key);return this.lookup(job.target,job.demand).catch(reason=>{if(job.consumer==='steam')throw reason;return failed;});
    }
  }
  private async drain(){if(!this.queue.length||this.runningEpoch!==null||this.stopped||!this.workAllowed())return;const epoch=this.runningEpoch=this.workEpoch;try{while(this.queue.length&&this.workCurrent(epoch)){
    const index=this.queue.findIndex(key=>{const job=this.jobs.get(key);return !job||job.consumer==='steam'&&!this.port.enabled()||!this.preparationState.storageBlocked&&(!this.preparationState.backgroundBlocked||job.priority||job.consumer!=='steam');});
    if(index<0)break;const key=this.queue.splice(index,1)[0],job=this.jobs.get(key);if(!job)continue;
    try{job.resolve(await (job.consumer==='steam'&&!this.port.enabled()?this.lookup(job.target,job.demand):this.prepare(job)));}catch(error){job.reject(error);}finally{if(this.jobs.get(key)===job)this.jobs.delete(key);}
  }}finally{if(this.runningEpoch===epoch){this.runningEpoch=null;this.changed('demand');}}}
  private waitForAutomaticSupplement(signal:AbortSignal,power:AbortSignal):Promise<void>{
    if(signal.aborted||power.aborted)return Promise.resolve();
    return new Promise(resolve=>{
      const finish=()=>{
        this.port.cancel(timer);
        signal.removeEventListener('abort',finish);
        if(power!==signal)power.removeEventListener('abort',finish);
        resolve();
      };
      // Separate inventory and automatic queue admission across CPU sampling windows.
      const timer=this.port.schedule(finish,64);
      signal.addEventListener('abort',finish,{once:true});
      if(power!==signal)power.addEventListener('abort',finish,{once:true});
    });
  }
  async supplement(includeInstalled=true,manual=false,inventoryRequestId='',originMask=0,signal?:AbortSignal,manualCurrent?:()=>boolean,onSubmit?:()=>void){if((!this.port.backgroundEnabled()&&!manual)||this.stopped||!this.workAllowed()||signal?.aborted)return;
    const power=getSharedPowerLifecycle();
    const scope=sharedPowerWriteScope(power),scopeKey=sharedPowerOperationKey(power);
    if(!scope||!scopeKey)return;
    const scanCurrent=()=>{
      const live=getSharedPowerLifecycle();
      return !live?.scopeReadbackPending&&sharedPowerOperationKey(live)===scopeKey&&
        (!manual||!!inventoryRequestId&&manualCurrent?.()!==false);
    };
    if(!scanCurrent())return;
    signal??=this.powerWork.signal;
    const workEpoch=this.workEpoch;
    let inventoryRetired=false;
    const readTargets=async(read:()=>Promise<WallpaperTarget[]>)=>{
      try{const rows=await read();return Array.isArray(rows)?rows:null;}
      catch(error){if(error instanceof Error&&error.message==='media-power-transition')inventoryRetired=true;return null;}
    };
    const [installed,library]=await Promise.all([includeInstalled?readTargets(()=>this.port.installed(signal)):Promise.resolve([]),readTargets(()=>this.port.invoke<WallpaperTarget[]>('gameMedia.inventory',{...(originMask?{originMask}:{}),powerScope:scope},{signal,timeoutMs:12000}))]);
    if((!this.port.backgroundEnabled()&&!manual)||!this.workCurrent(workEpoch)||signal.aborted)return;
    if(inventoryRetired||!scanCurrent())return 'retired' as const;
    const targets=new Map<string,WallpaperTarget>();
    const add=(target:WallpaperTarget)=>{const key=wallpaperTargetKey(target),prior=targets.get(key);
      if(!prior){targets.set(key,target);return;}
      const preferred=wallpaperSourcePriority(prior)<=wallpaperSourcePriority(target)?prior:target;
      // Keep the preferred native identity or shortcut's exact EXE/provenance
      // when several local records share one verified Steam store AppID.
      const merged={...target,...prior,...preferred,gameDirectory:preferred.gameDirectory||prior.gameDirectory||target.gameDirectory,lastPlayed:Math.max(Number(prior.lastPlayed)||0,Number(target.lastPlayed)||0)};
      for(const field of ['executable','steamAccount','shortcutAppId'] as const)if(preferred[field]===undefined)delete merged[field];
      targets.set(key,merged);
    };
    for(const target of installed||[])add({...target,sourceTier:1,catalogSource:'steam-native'});
    for(const target of library||[])add({...target,sourceTier:2,catalogSource:target.catalogSource==='steam-shortcut'||target.catalogSource==='local-console'?target.catalogSource:'ymcc-confirmed'});

    const readFailed=installed===null||library===null;
    if(readFailed&&!targets.size)return;
    // Empty successful reads may close the batch; partial or failed reads cannot confirm it.
    const confirmed=manual&&includeInstalled&&!readFailed?inventoryRequestId:'';
    if(!manual){
      await this.waitForAutomaticSupplement(signal,this.powerWork.signal);
      if(!this.port.backgroundEnabled()||!this.workCurrent(workEpoch)||signal.aborted)return;
    }
    if(!scanCurrent())return;
    // The library process owns supplementation; display consumers keep only
    // explicit foreground demand. Both paths share native revision leases.
    const batch=confirmed?{inventoryRequestId:confirmed}:manual?{inventoryBatchId:inventoryRequestId}:{};
    onSubmit?.();
    await this.port.invoke('gameMedia.background',{targets:[...targets.values()],replyStatus:false,...batch,powerScope:scope},{signal,timeoutMs:30000});
    if(confirmed)return 'submitted' as const;
  }
  preparationDescription(){const messages:Record<string,string>={
    'wallpaper-on-battery':'离电关闭已生效，播放、缓存和下载已暂停',
    'wallpaper-power-unknown':'正在确认真实电源，壁纸任务已暂停',
    'capacity-unavailable':'正在检查壁纸缓存；本地壁纸仍可使用',
    'media-power-transition':'睡眠恢复期间暂缓补齐；就绪后自动继续',
    'media-disk-space-low':'磁盘余量不足，已暂停补齐；本地壁纸仍可使用',
    'media-cache-budget-full':'已达自动壁纸缓存上限，补齐已暂停；当前壁纸保留',
    'media-cache-budget-unknown':'缓存状态暂不可读，已暂停补齐；稍后重试',
    'battery-saver':'节电模式下暂停后台补齐；当前壁纸仍可使用',
    'low-battery':'低电量时暂停后台补齐；当前壁纸仍可使用',
    'game-running':'游戏运行中暂停后台补齐；当前游戏仍可优先准备',
  };return messages[this.preparationState.reason]||'';}
  inspect(){return {running:this.runningEpoch!==null,queued:this.queue.length,tasks:this.jobs.size,...this.preparationState};}
  stop(){this.stopped=true;this.runningEpoch=null;this.powerWork.abort();this.retirePowerLookups();this.nativeAdmissions.clear();if(this.nextRetry!==null)this.port.cancel(this.nextRetry);for(const job of this.jobs.values())job.reject(Error('素材服务已停止'));this.jobs.clear();this.queue=[];this.listeners.clear();}
}
// One deferred scan per burst; a change arriving during a read is never lost.
const PASSIVE_INVENTORY_GAP_MS=10000;
export class MediaInventoryScan {
  private timer:ReturnType<typeof setTimeout>|null=null;private dueAt=Infinity;private lastStarted=-Infinity;
  private running:AbortController|null=null;private pending=false;private full=false;private urgent=false;private stopped=false;private originMask=0;
  constructor(private read:(includeInstalled:boolean,originMask:number,signal:AbortSignal)=>Promise<void>,private enabled:()=>boolean,private clock={schedule:(...args:Parameters<typeof setTimeout>)=>globalThis.setTimeout(...args),cancel:(timer:ReturnType<typeof setTimeout>)=>globalThis.clearTimeout(timer)}){}
  request(includeInstalled=false,passive=false,originMask=0){
    if(this.stopped||!this.enabled())return;
    this.pending=true;this.full ||= includeInstalled;this.urgent ||= !passive;this.originMask |= originMask;
    this.schedulePending();
  }
  private schedulePending(){
    if(!this.pending||this.running||this.stopped||!this.enabled())return;
    const now=performance.now();
    const delay=Math.max(this.full?0:250,this.urgent?0:this.lastStarted+PASSIVE_INVENTORY_GAP_MS-now);
    const dueAt=now+delay;
    if(this.timer!==null){if(dueAt>=this.dueAt)return;this.clock.cancel(this.timer);}
    const timer=this.clock.schedule(()=>{if(this.timer!==timer)return;this.timer=null;this.dueAt=Infinity;void this.run();},delay);
    this.timer=timer;this.dueAt=dueAt;
  }
  private async run(){
    const full=this.full,originMask=this.originMask;this.pending=this.full=this.urgent=false;this.originMask=0;
    if(this.stopped||!this.enabled())return;
    const work=this.running=new AbortController();this.lastStarted=performance.now();
    try{await this.read(full,originMask,work.signal);}catch{}finally{if(this.running===work){this.running=null;this.schedulePending();}}
  }
  replaceRead(signal:AbortSignal,includeInstalled:boolean,originMask:number,cancel=abortMediaWork){
    const work=this.running;
    if(!work||work.signal!==signal)return;
    this.running=null;
    this.request(includeInstalled,false,originMask);
    cancel(work);
  }
  cancelQueued(){
    const timer=this.timer;
    this.pending=this.full=this.urgent=false;this.originMask=0;
    this.timer=null;this.dueAt=Infinity;
    if(timer!==null)this.clock.cancel(timer);
  }
  retirePending(cancel=abortMediaWork){
    const work=this.running;
    this.running=null;
    this.cancelQueued();
    // Abort listeners may synchronously request the next scan.
    if(work)cancel(work);
  }
  stop(){this.stopped=true;this.retirePending();}
}
// A newly confirmed EXE may reuse an already-cached Steam asset. Notify its
// previous selection key exactly once; unrelated progress must remain inert.
export function reconcileMediaAliases(known:Map<string,string>,aliases:Record<string,string>,notify:(previous:string,key:string)=>unknown,current=()=>true){
  for(const [previous,key] of Object.entries(aliases)){
    if(!current())return;
    const prior=known.get(previous);
    if(prior===key)continue;
    known.set(previous,key);
    if(notify(previous,key)===false){if(prior===undefined)known.delete(previous);else known.set(previous,prior);}
  }
}
export const sharedGameMedia=new SharedGameMedia();
function abortMediaWork(work:AbortController){work.abort();}
export const steamWallpaperEnabled=()=>getUiSetting('steamDynamicWallpaperEnabled');
const steamWallpaperPreferenceKey='steamDynamicWallpaperEnabled';
type SteamWallpaperPermit=NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>;
let steamWallpaperWrite:SteamWallpaperPermit|undefined;
let steamWallpaperReadbackPending=false,steamWallpaperReading=false;
export function steamWallpaperPlaybackAllowed(){
  return steamWallpaperEnabled()&&!steamWallpaperReadbackPending&&(!steamWallpaperWrite||steamWallpaperWrite.current());
}
function reconcileSteamWallpaperPreference(){
  if(!steamWallpaperReadbackPending||steamWallpaperWrite||steamWallpaperReading)return;
  const permit=captureSharedPowerPublicationPermit();
  if(!permit)return;
  steamWallpaperReading=true;
  void refreshUiScopedSwitch(steamWallpaperPreferenceKey,permit).then(()=>{
    if(!permit.current())return;
    steamWallpaperReadbackPending=false;
    sharedGameMedia.changed('settings');
  }).catch(()=>{ /* Keep playback closed until a later Ready reads the setting. */ }).finally(()=>{
    steamWallpaperReading=false;
    if(!permit.current())reconcileSteamWallpaperPreference();
  });
}
export async function setSteamWallpaperEnabled(enabled:boolean,permit:SteamWallpaperPermit):Promise<boolean|undefined>{
  if(!permit.current()||steamWallpaperWrite)return;
  if(steamWallpaperReadbackPending){reconcileSteamWallpaperPreference();return;}
  steamWallpaperWrite=permit;
  try{
    const saved=await setUiScopedSwitch(steamWallpaperPreferenceKey,enabled,permit);
    if(!permit.current())return;
    return saved;
  }finally{
    if(!permit.current())steamWallpaperReadbackPending=true;
    steamWallpaperWrite=undefined;
    reconcileSteamWallpaperPreference();
  }
}
export function startSharedGameMedia(){
  let disposed=false,lastEnabled=false,admissionSuspended=true,refreshAgain=false;
  let watchStarted=false,watchConfirmed=false,watchAttempts=0,watchRepairPending=false,watchRepairUsed=false;
  const watchAttemptLimit=2;
  let watchRequest:AbortController|null=null,watchRetry:ReturnType<typeof setTimeout>|null=null;
  let watchTicket:string|undefined,watchMaintenance:AbortController|null=null,maintenanceDone=false,maintenanceAttempt='';
  let lastWatchSweep=-Infinity;
  const retireWatchMaintenance=(cancel=abortMediaWork)=>{const old=watchMaintenance;watchMaintenance=null;if(old)cancel(old);};
  const reconcileWatchMaintenance=(capacityRetry=false)=>{
    if(disposed||admissionSuspended||!watchTicket||watchMaintenance||(!capacityRetry&&maintenanceDone))return;
    if(capacityRetry&&performance.now()-lastWatchSweep<60000)return;
    const permit=captureSharedPowerPublicationPermit();
    if(!permit)return;
    const key=[...permit.wire.powerScope,permit.wire.powerPublicationRevision,getSharedPowerLifecycle()?.admissionRevision??0].join(':');
    // One attempt per publication; a missed reply cannot spin the IO pool.
    if(!capacityRetry&&key===maintenanceAttempt)return;
    maintenanceAttempt=key;
    lastWatchSweep=performance.now();
    const request=watchMaintenance=new AbortController();
    void invoke<boolean>('gameMedia.watch',{maintenanceWatchTicket:watchTicket,...(capacityRetry?{capacityRetry:true}:{}),...permit.wire},{timeoutMs:3000,signal:request.signal}).then(done=>{
      if(watchMaintenance!==request||done!==true||!permit.current())return;
      // A capacity retry may report reclaimed space from an incomplete sweep.
      if(!capacityRetry)maintenanceDone=true;
      // Orphan removal does not change the media index or signal its watcher.
      policy.request();
    }).catch(()=>{}).finally(()=>{
      if(watchMaintenance!==request)return;
      watchMaintenance=null;reconcileWatchMaintenance();
    });
  };
  const retireWatchRead=(cancel=abortMediaWork)=>{const old=watchRequest;watchRequest=null;if(old)cancel(old);};
  const cancelWatchRetry=()=>{if(watchRetry!==null)clearTimeout(watchRetry);watchRetry=null;};
  const needWatch=()=>watchStarted&&!disposed&&!admissionSuspended&&!watchConfirmed&&!watchRequest&&(watchAttempts<watchAttemptLimit||watchRepairPending);
  const registerWatch=()=>{
    if(!needWatch())return;
    const request=watchRequest=new AbortController();
    if(watchRepairPending)watchRepairPending=false;else ++watchAttempts;
    void invoke<boolean|{watchTicket:string}>('gameMedia.watch',{enabled:true,reportWatchTicket:true},{timeoutMs:3000,signal:request.signal}).then(ack=>{
      // An acknowledged passive watcher stays owned across sleep.
      if(disposed||watchRequest!==request)return;
      if(ack&&typeof ack==='object'&&typeof ack.watchTicket==='string'&&/^[1-9]\d*$/.test(ack.watchTicket))watchTicket=ack.watchTicket;
      if(ack===true||watchTicket){watchConfirmed=true;watchRepairPending=false;reconcileWatchMaintenance();}
    }).catch(()=>{}).finally(()=>{
      if(watchRequest!==request)return;
      watchRequest=null;reconcileWatch();
    });
  };
  const reconcileWatch=()=>{
    if(!needWatch()||watchRetry!==null)return;
    if(watchAttempts===0){registerWatch();return;}
    const timer=setTimeout(()=>{
      if(watchRetry!==timer)return;
      watchRetry=null;registerWatch();
    },500);watchRetry=timer;
  };
  const queueWatchRepair=()=>{
    if(!watchStarted||watchConfirmed||watchRetry!==null||watchAttempts<watchAttemptLimit||watchRepairUsed)return;
    watchRepairPending=watchRepairUsed=true;
  };
  let refreshWork:AbortController|null=null;
  let recoveryWork:AbortController|null=null;
  let refreshReadFailed=false,refreshReadConfirmed=false,refreshRepairActive=false;
  const retireRecovery=()=>{const work=recoveryWork;recoveryWork=null;work?.abort();};
  const detachSnapshotRead=()=>{
    const work=refreshWork;
    refreshWork=null;refreshAgain=false;
    refreshReadFailed=refreshReadConfirmed=refreshRepairActive=false;
    return work;
  };
  const retireRefresh=(cancel=abortMediaWork)=>{
    const work=detachSnapshotRead(),recovery=recoveryWork;
    recoveryWork=null;
    if(work)cancel(work);
    if(recovery&&recovery!==work)cancel(recovery);
  };
  sharedGameMedia.sharedPowerChanged(false,false);
  const revisions=new Map<string,{binding:number;playback?:string}>();const aliases=new Map<string,string>();
  const stopDownloads=gameMediaDownloads.start();
  const manualAllowed=()=>Number(gameMediaDownloads.state.manualUntil||0)>Date.now();
  const steamInventoryAllowed=()=>!disposed&&!admissionSuspended&&uiSettingsLoaded()&&!wallpaperPowerBlocked()&&(backgroundDownloadEnabled()||manualAllowed());
  const inventoryAdmission=()=>{
    const power=getSharedPowerLifecycle();
    return sharedPowerPublicationKey(power)??sharedPowerOperationKey(power);
  };
  let manualInventoryRead:{signal:AbortSignal;origins:number;operation:string|undefined;currentBatch:()=>boolean}|undefined;
  let inventoryReadSignal:AbortSignal|undefined;
  const scans=new MediaInventoryScan(async (full,origins,signal)=>{
    const {inventoryRequestId='',inventoryReadyId}=gameMediaDownloads.state;
    const manual=manualAllowed()&&!!inventoryRequestId&&inventoryRequestId!==inventoryReadyId;
    const admission=manual?inventoryAdmission():undefined;
    const currentBatch=()=>{
      const current=gameMediaDownloads.state;
      return manualAllowed()&&current.inventoryRequestId===inventoryRequestId&&current.inventoryReadyId!==inventoryRequestId;
    };
    const read=manual?{signal,origins,operation:sharedPowerOperationKey(getSharedPowerLifecycle()),currentBatch}:undefined;
    if(read)manualInventoryRead=read;
    inventoryReadSignal=signal;
    const finishRead=()=>{
      if(inventoryReadSignal===signal)inventoryReadSignal=undefined;
      if(read&&manualInventoryRead===read)manualInventoryRead=undefined;
    };
    try{
      const result=await sharedGameMedia.supplement(full,manual,inventoryRequestId,origins,signal,currentBatch,finishRead);
      // Native confirms the complete batch before replying. A power recovery
      // queued during submission need not repeat it while status catches up.
      if(result==='submitted'&&!signal.aborted&&!backgroundDownloadEnabled()&&currentBatch())scans.cancelQueued();
      if(result==='retired'&&admission&&manual&&!signal.aborted&&inventoryRequest===inventoryRequestId&&currentBatch()){
        retiredInventoryAdmission=admission;
        resumePendingInventory();
      }
    }finally{finishRead();}
  },steamInventoryAllowed);
  const inventoryReadyAt=Date.now()+30000;let inventoryBootTimer:ReturnType<typeof setTimeout>|null=null,inventoryFull=false,bootOrigins=0;
  const cancelBootInventory=()=>{
    if(inventoryBootTimer!==null)clearTimeout(inventoryBootTimer);
    inventoryBootTimer=null;inventoryFull=false;bootOrigins=0;
  };
  const scan=(origins:number,includeInstalled=true,passive=false)=>{
    if(Date.now()>=inventoryReadyAt){scans.request(includeInstalled,passive,origins);return;}
    if(!steamInventoryAllowed())return;
    inventoryFull ||= includeInstalled;bootOrigins |= origins;
    if(inventoryBootTimer===null)inventoryBootTimer=setTimeout(()=>{
      inventoryBootTimer=null;
      if(!disposed)scans.request(inventoryFull,false,bootOrigins);
      inventoryFull=false;bootOrigins=0;
    },Math.max(0,inventoryReadyAt-Date.now()));
  };
  let inventoryRequest='';
  let retiredInventoryAdmission:string|undefined;
  const resumePendingInventory=()=>{
    const {inventoryRequestId:id,inventoryReadyId}=gameMediaDownloads.state;
    if(disposed||admissionSuspended||!uiSettingsLoaded()||wallpaperPowerBlocked()||!manualAllowed()||!id||id===inventoryReadyId)return;
    const admission=inventoryAdmission();
    if(id===inventoryRequest&&(!retiredInventoryAdmission||!admission||retiredInventoryAdmission===admission))return;
    inventoryRequest=id;
    retiredInventoryAdmission=undefined;
    scan(InventoryOrigin.Manual);
  };
  let preparationProjection=0;
  const policy=new GameMediaPreparationPolicy({read:async(signal,own)=>{
    if(wallpaperPowerBlocked())return {blockedReason:wallpaperPowerReason()};
    const power=getSharedPowerLifecycle(),scope=sharedPowerWriteScope(power),operation=sharedPowerOperationKey(power);
    const permit=captureSharedPowerPublicationPermit();
    const current=()=>{
      if(disposed||signal.aborted||wallpaperPowerBlocked())return false;
      if(permit)return permit.current();
      const live=getSharedPowerLifecycle();
      return power?.publicationRevision===undefined&&live?.publicationRevision===undefined&&
        !!operation&&!live?.scopeReadbackPending&&sharedPowerOperationKey(live)===operation;
    };
    own(current);
    if(!scope||!current())return {};
    return invoke('gameMedia.preparationPolicy',permit?.wire??{powerScope:scope},{timeoutMs:5000,signal});
  },apply:(state,current)=>{
    const projection=++preparationProjection;
    const value=wallpaperPowerBlocked()?{backgroundBlocked:true,storageBlocked:true,reason:wallpaperPowerReason(),playback30Idle:false}:state;
    sharedGameMedia.setPreparationState(value);
    // Policy listeners can synchronously publish another power boundary.
    if(!disposed&&projection===preparationProjection&&current?.()!==false)gameMediaDownloads.policy(value.reason,value.playback30Idle);
  },queued:()=>sharedGameMedia.inspect().queued+Number(gameMediaDownloads.state.remaining||0)+Number(gameMediaDownloads.state.catalogPending===true),enabled:()=>!wallpaperPowerBlocked()&&(backgroundDownloadEnabled()||Number(gameMediaDownloads.state.manualUntil||0)>Date.now()),recheck:async(storageReason)=>{
    const capacityBlocked=(reason?:string)=>reason==='media-cache-budget-full'||reason==='media-cache-budget-unknown'||reason==='media-disk-space-low';
    const downloads=gameMediaDownloads.state;
    if(capacityBlocked(storageReason)||(Number(downloads.remaining||0)>0&&[downloads.reason,downloads.pauseReason,downloads.pendingReason,downloads.resourcePauseReason].some(capacityBlocked)))reconcileWatchMaintenance(true);
    await Promise.allSettled([refreshPolicyGameStrict(),gameMediaDownloads.recheck()]);if(!disposed)await refresh();
  }});
  type AdmissionGame=Parameters<typeof resolveSteamWallpaperIdentity>[0];
  let admissionGame:AdmissionGame|null=null,admissionKey='';
  type AdmissionObservation={key:string;observedAt:number};
  type AdmissionRefresh={observation?:AdmissionObservation;awaitingReadiness:boolean};
  let admissionRead:{controller:AbortController;observation:AdmissionObservation}|null=null;
  let admissionRefresh:AdmissionRefresh|null=null;
  const retireAdmissionRead=(cancel=abortMediaWork)=>{
    const old=admissionRead;admissionRead=null;if(old)cancel(old.controller);
  };
  let steamReading:AbortController|null=null;
  let steamPending=false,steamImmediate=false,steamReadNeedsScope=false,steamReadEpoch=0;
  let steamContext:{pid:number;birth:string;account:number;document:string;mode:SteamUiState['mode']}|undefined;
  let steamContextCurrent=false,steamNeedsPowerRecovery=false;
  let steamWakeRead:{confirmed:boolean;failed:boolean}|null=null;
  let steamNoticeTimer:ReturnType<typeof setTimeout>|null=null,steamLastRead=-Infinity;
  const steamInventoryOperation=()=>{
    const power=getSharedPowerLifecycle();
    return power?.scopeReadbackPending?undefined:sharedPowerOperationKey(power);
  };
  const clearSteamNoticeTimer=()=>{if(steamNoticeTimer!==null){clearTimeout(steamNoticeTimer);steamNoticeTimer=null;}};
  const retireSteamInventory=(cancel=abortMediaWork)=>{
    ++steamReadEpoch;steamPending=steamImmediate=steamReadNeedsScope=false;clearSteamNoticeTimer();
    steamWakeRead=null;
    const work=steamReading;steamReading=null;if(work)cancel(work);
  };
  const drainSteamInventory=()=>{
    if(!steamInventoryAllowed()){retireSteamInventory();return;}
    if(steamReading||!steamPending||steamReadNeedsScope)return;
    if(!steamInventoryOperation()){clearSteamNoticeTimer();return;}
    if(!steamImmediate&&steamNoticeTimer!==null)return;
    const delay=steamLastRead+STEAM_AUTOMATIC_READ_GAP_MS-performance.now();
    if(!steamImmediate&&delay>0){
      if(steamNoticeTimer===null)steamNoticeTimer=setTimeout(()=>{steamNoticeTimer=null;drainSteamInventory();},delay);
      return;
    }
    clearSteamNoticeTimer();void readSteamInventory();
  };
  const requestSteamInventory=(immediate=true)=>{
    if(!steamInventoryAllowed())return;
    steamPending=true;steamImmediate ||= immediate;++steamReadEpoch;
    drainSteamInventory();
  };
  const repairSteamWakeRead=()=>{
    if(steamReading||steamPending||!steamWakeRead?.confirmed||!steamWakeRead.failed||!steamInventoryAllowed())return;
    steamWakeRead=null;
    requestSteamInventory(false);
  };
  const applySteamInventoryState=(state:SteamUiState)=>{
    if(!state.known||!state.running||!state.pid||state.birth==='0'||!['desktop','bigpicture'].includes(state.mode)){
      if(steamContextCurrent){steamContextCurrent=false;sharedGameMedia.invalidateLookups();}return;
    }
    const account=Number.isSafeInteger(state.observedAccount)&&Number(state.observedAccount)>0&&Number(state.observedAccount)<=0xffffffff?state.observedAccount:0;
    const document=typeof state.modeEpoch==='string'&&state.modeEpoch.length<=96?state.modeEpoch:'';
    const previous=steamContext,processChanged=!previous||state.pid!==previous.pid||state.birth!==previous.birth;
    let origins=processChanged?InventoryOrigin.SteamProcess:0;
    if(previous){
      if(account!==previous.account)origins|=InventoryOrigin.SteamAccount;
      if(document!==previous.document)origins|=InventoryOrigin.SteamDocument;
      if(state.mode!==previous.mode)origins|=InventoryOrigin.SteamMode;
      if(!steamContextCurrent)origins|=InventoryOrigin.SteamRevalidated;
    }
    if(steamNeedsPowerRecovery)origins|=InventoryOrigin.PowerRecovery;
    if(!origins)return;
    steamContext={pid:state.pid,birth:state.birth,account,document,mode:state.mode};steamContextCurrent=true;steamNeedsPowerRecovery=false;
    sharedGameMedia.invalidateLookups();
    // Regaining proof of the same context can flap. Coalesce its background
    // inventory just like a page hint; scope changes and wake stay urgent.
    scan(origins,processChanged||!!(origins&InventoryOrigin.PowerRecovery)&&manualAllowed(),origins===InventoryOrigin.SteamRevalidated);
  };
  async function readSteamInventory(){
    const operation=steamInventoryOperation();
    if(!operation)return;
    const work=new AbortController();
    steamReading=work;steamPending=steamImmediate=false;steamLastRead=performance.now();const epoch=steamReadEpoch;
    const wake=steamWakeRead;
    try{
      // Reuse the native cache when available. A cache miss may still probe;
      // ordinary notifications share one pending read and one deadline.
      const state=await steamUi.read({automatic:true,signal:work.signal,shareNotification:true});
      if(!steamInventoryAllowed()||epoch!==steamReadEpoch||steamInventoryOperation()!==operation)return;
      if(wake&&steamWakeRead===wake){
        if(state.mode==='unknown')wake.failed=true;
        else steamWakeRead=null;
      }
      applySteamInventoryState(state);
    }catch{
      if(steamInventoryAllowed()&&epoch===steamReadEpoch&&steamInventoryOperation()===operation){
        if(wake&&steamWakeRead===wake)wake.failed=true;
        if(steamContextCurrent){steamContextCurrent=false;sharedGameMedia.invalidateLookups();}
      }
    }finally{
      if(steamReading===work){
        steamReading=null;
        // A settled stale read still needs the ordinary admitted callback to repair it.
        if(steamInventoryAllowed()&&steamInventoryOperation()!==operation){steamReadNeedsScope=true;return;}
        repairSteamWakeRead();
        if(steamPending)drainSteamInventory();
      }
    }
  }
  policy.suspend();
  const reconcileGameAdmission=(previous?:AdmissionObservation,cancel=abortMediaWork)=>{
    const game=admissionGame,enabled=!disposed&&!admissionSuspended&&uiSettingsLoaded()&&backgroundDownloadEnabled()&&!wallpaperPowerBlocked();
    const key=enabled&&game?JSON.stringify([game.pid,game.processCreated,game.path.toLowerCase(),game.identityGeneration,game.source,game.whitelistRule]):'';
    if(key===admissionKey)return;admissionKey=key;
    retireAdmissionRead(cancel);if(!game||!key)return;
    // Selection observation owns recency. A slow local lookup cannot make an
    // exited/replaced game newer or survive OFF, suspend, or an ABA handoff.
    const observedAt=previous?.key===key?previous.observedAt:Date.now();
    // Both the cache read and the subsequent enrollment belong to this observation.
    const power=getSharedPowerLifecycle(),scope=sharedPowerWriteScope(power),operation=sharedPowerOperationKey(power);
    if(!scope||power?.scopeReadbackPending){admissionKey='';return;}
    const read=admissionRead={controller:new AbortController(),observation:{key,observedAt}};
    void resolveSteamWallpaperIdentity({...game},read.controller.signal).then(target=>{
      if(admissionRead!==read)return;
      admissionRead=null;
      if(disposed||admissionSuspended||!uiSettingsLoaded()||!backgroundDownloadEnabled()||wallpaperPowerBlocked()||!target.verified)return;
      const live=getSharedPowerLifecycle();
      if(live?.scopeReadbackPending||sharedPowerOperationKey(live)!==operation)return;
      return invoke('gameMedia.background',{targets:[{...target,lastPlayed:observedAt}],replyStatus:false,powerScope:scope});
    }).catch(()=>{if(admissionRead===read)admissionRead=null;});
  };
  const confirmGameAdmission=(refresh:AdmissionRefresh,game:AdmissionGame|null)=>{
    if(disposed||admissionSuspended||admissionRefresh!==refresh)return;
    admissionRefresh=null;admissionGame=game?{...game}:null;reconcileGameAdmission(refresh.observation);
  };
  const continueGameAdmission=()=>{
    const refresh=admissionRefresh;
    if(refresh?.awaitingReadiness&&isPolicyGameCurrent())confirmGameAdmission(refresh,getPolicyGame());
  };
  const refreshGameAdmission=(firstReady:boolean,observation?:AdmissionObservation,cancel=abortMediaWork)=>{
    const refresh:AdmissionRefresh={observation,awaitingReadiness:false};
    admissionRefresh=refresh;
    retireAdmissionRead(cancel);admissionGame=null;admissionKey='';
    // The shared detector can confirm an unchanged game without publishing a selection event.
    void refreshPolicyGameStrict(firstReady?'observe':undefined).then(game=>confirmGameAdmission(refresh,game)).catch(()=>{
      if(admissionRefresh!==refresh)return;
      refresh.awaitingReadiness=true;continueGameAdmission();
    });
  };
  const gamePolicy=subscribePolicyGameStatus(game=>{
    const observation=admissionRefresh?.observation;
    admissionRefresh=null;admissionGame=game?{...game}:null;policy.game(!!game);reconcileGameAdmission(observation);
  });
  const gameReadiness=subscribePolicyGameReadiness(ready=>{if(ready)continueGameAdmission();});
  const powerPolicy=onPowerSourceNotification('observed',()=>policy.request());
  const saverPolicy=on('gameMedia.preparationPolicyChanged',()=>policy.request());
  let powerPhase='',powerGeneration=0,powerSuspendSerial=0,hasAdmittedPower=false,powerKnown:boolean|undefined,powerAdmitted:boolean|undefined;
  let powerNotificationSequence:number|undefined,lastAdmittedNotice:number|undefined;
  let powerAdmissionRevision=0,powerPublicationRevision:number|undefined;
  const lifecyclePolicy=onSharedPowerLifecycle(state=>{
    const admitted=isSharedPowerLifecycleAdmitted(state);
    const serial=state.suspendSerial??powerSuspendSerial;
    const notice=state.observedNotificationSequence??powerNotificationSequence;
    if(disposed||serial<powerSuspendSerial||(notice!==undefined&&powerNotificationSequence!==undefined&&notice<powerNotificationSequence))return;
    if(admitted)reconcileSteamWallpaperPreference();
    // Detach old work before abort listeners can deliver another power state.
    const retired=new Set<AbortController>();
    const cancel=(work:AbortController)=>{retired.add(work);};
    try{
      const noticeChanged=notice!==powerNotificationSequence;
      const publicationChanged=state.publicationRevision!==powerPublicationRevision;
      powerPublicationRevision=state.publicationRevision;
      const admissionRevision=state.admissionRevision??0;
      const admissionChanged=admissionRevision!==powerAdmissionRevision;
      powerNotificationSequence=notice;
      powerAdmissionRevision=admissionRevision;
      // A pending snapshot may carry the new notice before it permits repair.
      // Spend its opportunity only on an admitted fact, including a merged Ready.
      if(admitted&&notice!==undefined){
        if(hasAdmittedPower&&notice>(lastAdmittedNotice??-1)){
          watchRepairUsed=false;
          queueWatchRepair();
        }
        lastAdmittedNotice=notice;
      }
      if(!admissionChanged&&powerPhase===state.phase&&powerGeneration===state.generation&&powerKnown===state.known&&powerAdmitted===admitted&&serial===powerSuspendSerial){
        if(admitted){
          reconcileWatchMaintenance();
          if((noticeChanged||publicationChanged)&&retiredInventoryAdmission)resumePendingInventory();
        }
        // A notification can retire in-flight observations without changing Ready.
        if(admitted&&noticeChanged){
          const read=manualInventoryRead;
          // Only the pre-submit read may be replaced while its reply is outstanding.
          if(read&&!read.signal.aborted&&read.currentBatch()&&read.operation!==sharedPowerOperationKey(getSharedPowerLifecycle())){
            manualInventoryRead=undefined;
            scans.replaceRead(read.signal,true,read.origins|InventoryOrigin.Manual,cancel);
          }
          sharedGameMedia.retirePowerLookups(cancel);
          // Coalesce repair until the outstanding registration settles.
          if(watchRepairPending)reconcileWatch();
          if(admissionRead||admissionRefresh)refreshGameAdmission(false,admissionRead?.observation??admissionRefresh?.observation,cancel);
          policy.notificationAdvanced(cancel);
          if(steamWakeRead)steamWakeRead.confirmed=false;
          if(steamReading||steamReadNeedsScope){
            const wake=steamWakeRead;
            retireSteamInventory(cancel);steamWakeRead=wake;
            requestSteamInventory(false);
          }else if(steamPending)drainSteamInventory();
          if(refreshWork||recoveryWork){retireRefresh(cancel);void refresh();}
          else repairRefresh();
        }else if(admitted&&publicationChanged){
          policy.notificationAdvanced(cancel);
          if(refreshWork){
            const work=detachSnapshotRead();
            if(work&&work!==recoveryWork)cancel(work);
            void refresh();
          }
        }
        return;
      }
      const nativeScopeChanged=powerGeneration>0&&(powerGeneration!==state.generation||serial!==powerSuspendSerial);
      // Reentrant Ready can hide the denial from this subscriber.
      const readmitted=admissionChanged&&admitted&&powerAdmitted===true&&!nativeScopeChanged;
      const scopeChanged=nativeScopeChanged||readmitted;
      const pendingAdmission=admissionRead||admissionRefresh;
      const originalObservation=admissionRead?.observation??admissionRefresh?.observation;
      const firstReady=admitted&&!hasAdmittedPower;
      hasAdmittedPower ||= admitted;
      powerPhase=state.phase;powerGeneration=state.generation;powerSuspendSerial=serial;powerKnown=state.known;powerAdmitted=admitted;
      admissionSuspended=!admitted;
      if(!admitted||scopeChanged){watchRepairPending=false;cancelWatchRetry();retireWatchMaintenance(cancel);}
      if(scopeChanged){
        // The Native owner checks ingress order, so the new boundary need not
        // wait for the reply to a registration posted before it.
        retireWatchRead(cancel);watchAttempts=0;watchRepairUsed=false;
      }
      if(admitted){reconcileWatch();reconcileWatchMaintenance();}
      if(!admitted||scopeChanged){
        retireSteamInventory(cancel);retireRefresh(cancel);scans.retirePending(cancel);
        inventoryRequest='';
        retiredInventoryAdmission=undefined;
        cancelBootInventory();steamContextCurrent=false;steamNeedsPowerRecovery=true;
        steamWakeRead={confirmed:false,failed:false};
      }
      sharedGameMedia.sharedPowerChanged(admitted,scopeChanged,cancel);
      if(!admitted){admissionRefresh=null;reconcileGameAdmission(undefined,cancel);policy.suspend(cancel);return;}
      resumePendingInventory();
      if(firstReady&&lastEnabled)scan(InventoryOrigin.Enabled);
      if(!readmitted||pendingAdmission)refreshGameAdmission(firstReady,readmitted?originalObservation:undefined,cancel);
      policy.resume(cancel);if(lastEnabled||manualAllowed())requestSteamInventory();void refresh();
    }finally{
      for(const work of retired)work.abort();
    }
  },{observeSuspendSerial:true,observeNotificationSequence:true,observePublicationRevision:true,onReadyRecheck:state=>{
    if(disposed||admissionSuspended||!isSharedPowerLifecycleAdmitted(state)||state.generation!==powerGeneration||
      (state.suspendSerial??powerSuspendSerial)!==powerSuspendSerial||state.observedNotificationSequence!==powerNotificationSequence||
      (state.admissionRevision??0)!==powerAdmissionRevision)return;
    reconcileSteamWallpaperPreference();
    if(steamWakeRead&&steamInventoryAllowed()){
      steamWakeRead.confirmed=true;
      repairSteamWakeRead();
    }
    if(!refreshRepairActive&&!wallpaperPowerBlocked()){
      if(refreshWork)refreshReadConfirmed=true;
      else repairRefresh();
    }
    policy.readyRechecked();
    queueWatchRepair();
    reconcileWatch();
    reconcileWatchMaintenance();
  }});
  const demandPolicy=sharedGameMedia.subscribe(reason=>{if(reason==='demand')policy.demand();else if(reason==='retry')policy.request();});
  const completionPolicy=gameMediaDownloads.watchCompleted(()=>{void refresh();});
  const downloadPolicy=gameMediaDownloads.subscribe(()=>policy.demand());
  policy.request();
  function repairRefresh(){
    if(!refreshReadFailed||refreshRepairActive||disposed||admissionSuspended||wallpaperPowerBlocked())return;
    void refresh(true);
  }
  async function refresh(repair=false){
    if(disposed||admissionSuspended||wallpaperPowerBlocked())return;
    const power=getSharedPowerLifecycle(),scope=sharedPowerWriteScope(power);
    if(!scope||power?.scopeReadbackPending)return;
    // Capture the validated numbers once. Each row still checks fresh authority.
    const [generation,suspendSerial,notificationSequence]=scope;
    const admissionRevision=power?.admissionRevision??0;
    if(refreshWork){refreshAgain=true;return;}
    const powerEpoch=captureWallpaperPower(),work=new AbortController();refreshWork=work;
    refreshRepairActive=repair;refreshReadFailed=refreshReadConfirmed=false;
    const stillAdmitted=()=>{
      const live=getSharedPowerLifecycle();
      return !disposed&&!admissionSuspended&&wallpaperPowerCurrent(powerEpoch)&&live!==null&&
        !live.scopeReadbackPending&&isSharedPowerLifecycleAdmitted(live)&&live.generation===generation&&
        live.suspendSerial===suspendSerial&&live.observedNotificationSequence===notificationSequence&&
        (live.admissionRevision??0)===admissionRevision;
    };
    const publication=power?.publicationRevision;
    const current=()=>refreshWork===work&&stillAdmitted()&&getSharedPowerLifecycle()?.publicationRevision===publication;
    try{
      let state:{entries:Record<string,MediaRefreshEntry>;aliases?:Record<string,string>};
      try{state=await invoke<typeof state>('gameMedia.snapshot',{view:'refresh-v1',wallpaperPlayback:true,powerScope:scope}, {signal:work.signal,timeoutMs:5000});}
      catch{if(current())refreshReadFailed=true;return;}
      if(!current())return;
      retireRecovery();
      const recovery:SnapshotRecovery[]=[];
      reconcileMediaAliases(aliases,state.aliases||{},(previous,key)=>{
        revisions.delete(previous);sharedGameMedia.changed('asset',previous);
        if(!current())return false;
        window.dispatchEvent(new CustomEvent('game-media:changed',{detail:{key:previous,canonicalKey:key}}));
      },current);
      for(const entry of Object.values(state.entries)){
        if(!current())return;
        const old=revisions.get(entry.key),binding=entry.bindingRevision,playback=entry.wallpaperPlaybackStamp;
        if(old?.binding!==binding||old?.playback!==playback){
          const playbackOnly=old?.binding===binding;
          if(!playbackOnly||playback){
            const ready=entry.ready===true&&!entry.deleted;
            sharedGameMedia.changed(playbackOnly?'wallpaper-playback':'asset',entry.key);
            if(!current())return;
            revisions.set(entry.key,{binding,playback});
            window.dispatchEvent(new CustomEvent('game-media:changed',{detail:{key:entry.key,revision:binding,ready,executable:ready?entry.executable:undefined,playbackOnly}}));
            if(!current())return;
          }else revisions.set(entry.key,{binding,playback});
        }
        const requested=entry.refreshRequested===true;
        const consumer=requested?'library':entry.demandConsumer==='steam'?'steam':entry.demandConsumer==='ymcc'?'ymcc':entry.demandConsumer==='library'||!entry.demandConsumer?'library':null;
        const owned=!wallpaperPowerBlocked()&&(consumer==='steam'?steamWallpaperPlaybackAllowed():consumer==='ymcc'?getUiSetting('dynamicBackgroundEnabled'):consumer==='library'&&(requested||backgroundDownloadEnabled()||manualAllowed()));
        const pending=entry.status==='pending',observedAt=Date.now();
        const partial=entry.ready&&!gameMediaPairComplete(entry,observedAt)&&Number(entry.leaseUntil||0)<=observedAt;
        const recoverable=pending||entry.status==='error'||partial;
        const deadline=Number(pending?entry.leaseUntil:entry.retryAt)||0;
        if(owned&&recoverable&&!entry.deleted&&deadline>observedAt)sharedGameMedia.retryWhen(deadline,observedAt);
        const retry=owned&&recoverable&&deadline<=observedAt;
        if(consumer&&consumer!=='steam'&&(requested||retry)&&(entry.appId||entry.executable)&&!entry.deleted){
          recovery.push({target:{appId:entry.appId||0,name:entry.name||'',executable:entry.executable,verified:entry.identityVerified===true},consumer,
            current:()=>stillAdmitted()&&(consumer==='ymcc'?getUiSetting('dynamicBackgroundEnabled'):requested||backgroundDownloadEnabled()||manualAllowed())});
        }
      }
      if(current()&&recovery.length){recoveryWork=work;sharedGameMedia.restoreSnapshot(recovery,work.signal,()=>{if(recoveryWork===work)recoveryWork=null;});}
    }catch{}finally{if(refreshWork===work){
      refreshWork=null;
      // Only a later public confirmation can restart a failed repair.
      refreshRepairActive=false;
      const confirmed=refreshReadConfirmed;refreshReadConfirmed=false;
      if(refreshAgain){refreshAgain=false;void refresh();}
      else if(confirmed)repairRefresh();
    }}
  }
  const off=on('gameMedia.changed',()=>{retireRecovery();sharedGameMedia.invalidateLookups();policy.request();void refresh();});
  const inventory=on('gameMedia.inventoryChanged',()=>{sharedGameMedia.changed('inventory-commit');scan(InventoryOrigin.LibraryNotice,true,true);});
  const rescanRequest=gameMediaDownloads.subscribe(resumePendingInventory);
  const settings=()=>{
    const enabled=uiSettingsLoaded()&&backgroundDownloadEnabled()&&!wallpaperPowerBlocked();
    reconcileGameAdmission();sharedGameMedia.reconcilePreparation();sharedGameMedia.changed('settings');
    if(enabled&&!lastEnabled){scan(InventoryOrigin.Enabled);requestSteamInventory();}
    else if(!enabled){
      if(steamInventoryAllowed())++steamReadEpoch;
      else{
        // Keep the current read owned until it settles; only discard queued
        // automatic work when no manual request can consume it.
        if(lastEnabled||inventoryBootTimer!==null){cancelBootInventory();scans.cancelQueued();}
        retireSteamInventory();
      }
    }
    lastEnabled=enabled;resumePendingInventory();
  };
  const powerChanged=subscribeWallpaperPowerChanged(blocked=>{
    if(blocked){
      // AC recovery asks for a fresh full scan. Never wait on a stale read
      // or abort a batch already submitted to the native download owner.
      cancelBootInventory();
      if(inventoryReadSignal)scans.retirePending();
      else scans.cancelQueued();
      retireSteamInventory();retireRefresh();
    }
    sharedGameMedia.reconcilePreparation();reconcileGameAdmission();
    // Keep admission closed until the existing policy owner confirms game/storage state.
    gameMediaDownloads.policy(blocked?wallpaperPowerReason():'capacity-unavailable');
    sharedGameMedia.changed('settings');policy.demand();
    if(!blocked){
      // Skip even the startup scan timer when neither automatic nor manual
      // inventory is allowed. Active playback still needs its own refresh.
      if(steamInventoryAllowed()){scan(InventoryOrigin.PowerRecovery);requestSteamInventory();}
      policy.request();void refresh();
    }
  });
  window.addEventListener('ui-settings:changed',settings);window.addEventListener('ui-settings:loaded',settings);
  const steam=steamUi.subscribe(published=>{
    if(!published){requestSteamInventory(false);return;}
    if(!steamInventoryAllowed())return;
    retireSteamInventory();
    applySteamInventoryState(published);
  },{publishedMediaState:true});
  const retry=sharedGameMedia.subscribe(reason=>{if(reason==='retry')void refresh();else if(reason==='inventory')scan(InventoryOrigin.PageHint,false,true);});
  watchStarted=true;reconcileWatch();settings();
  return()=>{
    if(disposed)return;disposed=true;admissionRefresh=null;gameReadiness();cancelWatchRetry();retireWatchRead();retireWatchMaintenance();
    retireAdmissionRead();retireSteamInventory();retireRefresh();powerChanged();if(inventoryBootTimer!==null)clearTimeout(inventoryBootTimer);stopDownloads();policy.stop();gamePolicy();powerPolicy();saverPolicy();lifecyclePolicy();demandPolicy();downloadPolicy();completionPolicy();rescanRequest();scans.stop();off();inventory();steam();retry();window.removeEventListener('ui-settings:changed',settings);window.removeEventListener('ui-settings:loaded',settings);void invoke('gameMedia.watch',{enabled:false},{timeoutMs:3000}).catch(()=>{});sharedGameMedia.stop();
  };
}
