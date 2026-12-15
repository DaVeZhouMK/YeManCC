import {wallpaperPowerBlocked,wallpaperPowerReason,subscribeWallpaperPowerChanged} from './wallpaperPowerPolicy';
import {invoke,on,IpcRemoteError} from './ipc';
import {getSharedPowerLifecycle,onSharedPowerLifecycle,isSharedPowerLifecycleAdmitted,sharedPowerOperationKey,sharedPowerPublicationKey,sharedPowerWriteScope} from './powerLifecycleState';
import {getUiSetting,uiSettingsLoaded} from './uiSettings';
export interface MediaDownloadState {checkpointReadable?:boolean;recoveryRequired?:boolean;startupProtectionUntil?:number;autoStopped?:number;pendingReason?:string;nextDueAt?:number;inventoryAwaitUntil?:number;inventoryReadyId?:string;manualTotal?:number;manualCompleted?:number;manualUntil?:number;manualState?:string;manualSelectedCacheOverride?:boolean;manualRequestId?:string;inventoryRequestId?:string;catalogPending?:boolean;heartbeatAt?:number;updatedAt?:number;catalogStatus?:string;catalogError?:string;catalogRetryAt?:number;catalogCount?:number;sourceCounts?:{popular:number;steamNative:number;steamShortcuts?:number;identifying?:number;ymccConfirmed:number;other:number};statusRevision?:number;activeCount?:number;parallelSlots?:number;resumedBytes?:number;resourcePauseReason?:string;systemCpuPct?:number;cpuThreshold?:number;enabled?:boolean;phase?:string;pauseReason?:string;reason?:string;current?:{name?:string;appId?:number};bytes?:number;totalBytes?:number;completed?:number;remaining?:number;failed?:number;total?:number;unavailable?:number;workerPid?:number;}
function downloadStatusAdmission(power: ReturnType<typeof getSharedPowerLifecycle>) {
  return sharedPowerPublicationKey(power) ?? sharedPowerOperationKey(power);
}
function downloadReadUnavailable(state:MediaDownloadState){return state.checkpointReadable===false||state.phase==='deferred'&&['queue-unreadable','media-download-checkpoint-upgrade-required','host-unavailable'].includes(state.reason||'');}
const capacityPauses:ReadonlyMap<string,string>=new Map([
  ['media-cache-budget-full','已达自动壁纸缓存上限，当前壁纸保留'],
  ['media-cache-budget-unknown','壁纸缓存用量暂不可确认，等待复查'],
  ['media-disk-space-low','磁盘余量不足，当前壁纸保留'],
  ['media-storage-unavailable','存储暂不可用，等待恢复后继续下载'],
]);
export interface MediaDownloadState {waitingForAcceleration?:number;}
export function accelerationWaitCount(state:MediaDownloadState){
  const count=state.waitingForAcceleration??0;
  return Number.isSafeInteger(count)&&count>0&&Number.isSafeInteger(state.unavailable)&&
    count<=state.unavailable!&&state.unavailable!<=(state.completed??0)?count:0;
}
type ManualDownloadReply=MediaDownloadState&{manualReceipt?:{action:'start'|'cancel';requestId:string}};
export function downloadDescription(state:MediaDownloadState){
  const label=currentDownloadDescription(state);
  return label+(!downloadReadUnavailable(state)&&state.checkpointReadable===true&&state.recoveryRequired===true?' · 部分历史记录待确认':'');
}
function currentDownloadDescription(state:MediaDownloadState){
  if(downloadReadUnavailable(state))return downloadInterruptionReason(state.reason||'')||'下载队列暂不可读，稍后恢复';
  const now=Date.now(),manual=Number(state.manualUntil||0)>now;
  if(state.enabled===false&&!manual){const reason=downloadInterruptionReason(state.reason||'');return '后台下载已关闭'+(reason?' · '+reason:'');}
  const idle=!state.workerPid&&!state.activeCount;
  const preparing=Number(state.inventoryAwaitUntil||0)>now&&state.inventoryReadyId!==state.inventoryRequestId;
  const waiting=Number(state.nextDueAt||0)>now&&idle;
  const drained=!manual&&idle&&!waiting&&!preparing&&!state.catalogPending&&!state.failed&&
    (state.total||0)>0&&state.remaining===0&&state.completed===state.total;
  const recovering=drained?accelerationWaitCount(state):0;
  if(drained&&!recovering&&(['pending','completed'].includes(state.phase||'')||state.phase==='paused'&&state.nextDueAt===-1))
    return `本轮已处理 · ${state.completed} / ${state.total}${state.unavailable?` · ${state.unavailable} 个已跳过，不影响其他游戏`:''}`;
  const pauses:Record<string,string>={'wallpaper-on-battery':'离电关闭已生效，壁纸缓存和下载已暂停','wallpaper-power-unknown':'正在确认真实电源，壁纸任务已暂停','game-running':'游戏运行中，后台下载已暂停','battery-saver':'节电模式下暂停后台下载','low-battery':'低电量，后台下载已暂停','capacity-unavailable':'正在检查下载条件','media-power-transition':'电源切换中，后台下载已暂停'};
  const resource:Record<string,string>={'startup-protection':'启动保护：前 30 秒不自动下载','on-battery':'电池模式，自动下载已停止','power-unknown':'正在确认供电，暂不自动下载','cpu-unknown':'正在检测 CPU 负载','cpu-busy':`CPU 占用超过 ${state.cpuThreshold||15}%，自动下载已暂停`,'cpu-recovering':'CPU 负载下降，稳定后继续下载'};
  const resourcePause=manual&&['cpu-busy','cpu-unknown','cpu-recovering'].includes(state.resourcePauseReason||'')?'':state.resourcePauseReason;
  if(resourcePause)return resource[resourcePause]||capacityPauses.get(resourcePause)||'后台下载等待恢复';
  if(state.pauseReason&&!(manual&&(state.pauseReason==='game-running'||state.manualSelectedCacheOverride===true&&['media-cache-budget-full','media-cache-budget-unknown'].includes(state.pauseReason))))return (capacityPauses.get(state.pauseReason)||pauses[state.pauseReason]||'后台下载已暂停，条件恢复后继续')+(/video-selection-expired/.test(state.reason||'')?' · '+downloadInterruptionReason(state.reason||''):'');
  const count=manual&&(state.manualTotal||0)>0?`${state.manualCompleted||0} / ${state.manualTotal}`:`${state.completed||0} / ${state.total||0}`;
  if(recovering){
    const skipped=state.unavailable!-recovering;
    return `${recovering} 个等待加速恢复${skipped?` · ${skipped} 个已跳过`:''}`;
  }
  if(waiting){const reason=downloadInterruptionReason(state.pendingReason||state.reason||'');const seconds=Math.max(1,Math.ceil((Number(state.nextDueAt)-now)/1000));return `${manual?'手动补齐':'后台下载'}等待重试 · ${reason||'本轮剩余任务暂不可用'} · 约 ${seconds} 秒后复查 · ${count}`;}
  if(state.phase==='retrying'||state.phase==='requesting')return `${manual?'手动补齐':'后台下载'}${state.phase==='retrying'?'等待重试':'正在重新请求'}${state.current?.name?` · ${state.current.name}`:''} · ${count}`;
  if(manual){const detail=preparing?'正在获取游戏清单':state.workerPid?'下载进程正在准备':'正在启动下载';return `手动补齐中 · ${state.current?.name||detail}${preparing?'':` · ${count}`}`;}
  if(state.phase==='identifying')return `正在识别已加入 Steam 的非 Steam 游戏 · ${state.current?.name||''} · ${count}`;
  if(['starting','resolving','downloading','publishing'].includes(state.phase||''))return `${(state.activeCount||0)>1?`正在下载 ${state.activeCount} 个`:state.current?.name||'正在准备壁纸'}${state.resumedBytes?' · 断点续传':''} · ${count}${state.totalBytes?` · ${Math.min(100,Math.floor((state.bytes||0)*100/state.totalBytes))}%`:''}`;
  if(state.phase==='deferred'||state.phase==='paused'){const reason=downloadInterruptionReason(state.pendingReason||state.reason||'');return `${reason||'后台下载等待恢复'} · ${count}`;}
  if(preparing||state.catalogPending)return '正在准备本轮队列';
  if((state.failed||0)>0)return `壁纸下载未完成 · ${state.failed} 项失败 · ${count}`;
  if((state.remaining||0)>0)return `壁纸等待下载 · ${state.remaining} 项待办 · ${count}`;
  return '等待补齐动态壁纸';
}
export function downloadInterruptionReason(reason:string){
  const capacityPause=capacityPauses.get(reason);if(capacityPause)return capacityPause;
  if(reason==='media-steam-facts-unavailable')return '正在等待 Steam 状态确认，稍后自动重试';
  if(reason==='download-source-cleanup-incomplete')return '正在等待后台任务退出，稍后自动重试';
  if(/automatic-.*budget-exhausted/.test(reason))return '该游戏已用尽自动尝试预算，已跳过；可手动重试';
  if(/video-selection-expired/.test(reason))return '所选视频已失效，请重新搜索；原壁纸已保留';
  if(/media-size-invalid/.test(reason))return '视频超过单文件限制，保留原壁纸';
  if(/store-unavailable/.test(reason))return '商店资料暂不可用，本轮已跳过';
  if(/not-game-or-no-video|no-dynamic-video/.test(reason))return '该条目暂无动态素材，本轮已跳过';
  if(/cache-owned-or-deferred/.test(reason))return '素材正由其他任务处理，等待归还后继续';
  if(/identity-helper-unavailable/.test(reason))return '识别组件暂不可用，组件恢复后重新识别';
  if(/identity-target-unavailable/.test(reason))return '游戏路径暂不可用，文件恢复后重新识别';
  if(/identity-worker-unavailable/.test(reason))return '识别组件或游戏路径不可用，恢复后重新识别';
  if(/identity-timeout/.test(reason))return '非 Steam 游戏识别超时，已退出并等待重试';
  if(/identity-network-unavailable/.test(reason))return 'Steam 身份查询网络暂不可用，等待自动重试';
  if(/identity-unconfirmed/.test(reason))return '非 Steam 游戏身份尚未确认，保留队列稍后重试';
  if(/shortcut-no-longer-current/.test(reason))return 'Steam 账号或快捷方式已变化，等待确认后继续';
  if(/upgrade-required/.test(reason))return '游戏库下载组件待更新';
  if(/worker-stalled/.test(reason))return '下载无进展，已退出并等待重试';
  if(/task-timeout|task-time-budget/.test(reason))return '单项下载超时，已退出并等待重试';
  if(/session-timeout/.test(reason))return '本批下载已达时限，保存队列后继续';
  if(/staging-budget-full/.test(reason))return '下载暂存空间已满，等待腾出空间后继续';
  if(/storage-unavailable|data-root-unwritable|media-write|media-publish/.test(reason))return '存储暂不可用，等待恢复后继续下载';
  if(/video-incomplete|video-structure|slot-container/.test(reason))return '素材格式异常，保留原壁纸并等待重试';
  if(/network|http|truncated|download-failed/.test(reason))return '网络下载中断，等待自动重试';
  if(/worker-exited/.test(reason))return '下载进程异常退出，等待自动恢复';
  if(/launch|job-|resume-failed/.test(reason))return '下载进程启动失败，等待自动恢复';
  if(/owner-stopped/.test(reason))return 'YMCC 已结束，队列已保留';
  if(/queue-unreadable/.test(reason))return '下载队列暂不可读，稍后恢复';
  if(/host-unavailable/.test(reason))return '下载接口暂不可用，等待恢复';
  return '';
}
interface DownloadPorts {
  workAllowed:()=>boolean;invoke:typeof invoke;enabled:()=>boolean;ready:()=>boolean;threshold:()=>number;
  subscribePower:typeof onSharedPowerLifecycle;
  readPower:typeof getSharedPowerLifecycle;
  listen:(listener:(state:MediaDownloadState)=>void)=>()=>void;
  schedule:typeof setTimeout;cancel:typeof clearTimeout;
}
export class MediaDownloads {
  state:MediaDownloadState={};
  private listeners=new Set<()=>void>();private pause='capacity-unavailable';private playback30Idle=false;private submittedPlayback30Idle=false;
  private configurationInterrupted=false;private configurationDeferredByPower=false;
  // null means no deferred read; a boolean carries its remaining retry.
  private wakeReadDeferred:boolean|null=null;
  private wakeReadCanRetry=false;
  private wakeStatusPending=false;
  private wakeStatusFollowup=false;
  private wakeProgressRevision=0;
  private statusDeniedAdmission:string|undefined;
  private active=false;private suspended=false;private syncing=false;private again=false;private epoch=0;
  private applied='';private submitted='';private failures=0;
  private checking:Promise<void>|null=null;private reading:Promise<void>|null=null;
  private readAbort:AbortController|null=null;private commandGeneration=0;
  private authoritativeRevision=0;private acceptedNativeStates=0;private readFailureKey='';
  private startupTimer:ReturnType<typeof setTimeout>|null=null;private startupChecked=false;private startupDeadline=0;
  private retry:ReturnType<typeof setTimeout>|null=null;private port:DownloadPorts;
  constructor(port:Partial<DownloadPorts>={}){
    this.port={workAllowed:()=>!wallpaperPowerBlocked(),invoke,enabled:()=>getUiSetting('steamWallpaperBackgroundDownload'),ready:uiSettingsLoaded,threshold:()=>getUiSetting('steamWallpaperDownloadCpuThreshold'),subscribePower:onSharedPowerLifecycle,readPower:getSharedPowerLifecycle,listen:listener=>on<MediaDownloadState>('gameMedia.downloadsChanged',listener),schedule:(...args)=>globalThis.setTimeout(...args),cancel:timer=>globalThis.clearTimeout(timer),...port};
  }
  private display(state:MediaDownloadState){
    this.state=state;this.armStartupCheck();
    // Observers must not interrupt native receipt handling or recovery scheduling.
    for(const listener of this.listeners){try{void Promise.resolve(listener()).catch(()=>{});}catch{}}
  }
  private cancelStartupCheck(){if(this.startupTimer!==null)this.port.cancel(this.startupTimer);this.startupTimer=null;}
  private armStartupCheck(){
    const wanted=this.active&&!this.suspended&&this.port.workAllowed()&&this.port.ready()&&(this.port.enabled()||Number(this.state.manualUntil||0)>Date.now())&&this.state.resourcePauseReason==='startup-protection';
    if(!wanted){this.cancelStartupCheck();this.startupChecked=false;this.startupDeadline=0;return;}
    const deadline=Number(this.state.startupProtectionUntil)||0;
    if(deadline!==this.startupDeadline){this.cancelStartupCheck();this.startupChecked=false;this.startupDeadline=deadline;}
    if(this.startupTimer!==null||this.reading)return;
    // Only a native snapshot can release admission. The deadline just repairs
    // a missed completion push, including when no queued work remains.
    const delay=this.startupChecked?20000:deadline?Math.max(250,Math.min(30000,deadline-Date.now())):30000;
    this.startupTimer=this.port.schedule(()=>{this.startupTimer=null;this.startupChecked=true;void this.refresh();},delay);
  }
  private configurationArgs(){
    return {enabled:this.port.enabled(),pauseReason:this.pause,cpuThreshold:this.port.threshold(),catalog:false,playback30Idle:this.playback30Idle};
  }
  private retireCommandScope(keepRetry=false){
    // A read can confirm the in-flight policy while a newer setting still waits behind it.
    const queuedConfiguration=this.again&&JSON.stringify(this.configurationArgs())!==this.applied;
    if((this.syncing&&(this.applied!==this.submitted||queuedConfiguration))||(!keepRetry&&this.retry!==null)){this.configurationInterrupted=true;this.applied='';}
    ++this.commandGeneration;this.checking=null;this.again=false;
    if(!keepRetry)this.cancelRetry();
  }
  private detachReadScope(){
    const old=this.readAbort;
    this.readAbort=null;
    this.reading=null;
    this.wakeReadDeferred=null;
    this.wakeReadCanRetry=false;
    this.wakeStatusPending=false;
    this.wakeStatusFollowup=false;
    this.cancelStartupCheck();
    return old;
  }
  private reconcileInterruptedConfiguration(state:MediaDownloadState){
    if(!this.configurationInterrupted||!this.active||this.suspended||!this.port.workAllowed()||downloadReadUnavailable(state))return;
    if(!Number.isSafeInteger(state.statusRevision)||Number(state.statusRevision)<=0||Number(state.statusRevision)<this.authoritativeRevision||typeof state.enabled!=='boolean'||typeof state.pauseReason!=='string'||typeof state.cpuThreshold!=='number')return;
    const args=this.configurationArgs();
    const signature=JSON.stringify(args);
    // Only current Native truth for the same submitted idempotent policy can
    // acknowledge an interrupted return. A different newer preference still
    // passes through the original serial sync owner after the old local wait.
    if(!this.submittedPlayback30Idle&&signature===this.submitted&&state.enabled===args.enabled&&state.pauseReason===args.pauseReason&&state.cpuThreshold===args.cpuThreshold){
      this.applied=signature;this.configurationInterrupted=false;this.failures=0;this.cancelRetry();return;
    }
    this.configurationInterrupted=false;this.cancelRetry();this.applied='';this.sync();
  }
  refresh(retryWakeRead=false):Promise<void>{
    if(!this.active||this.suspended)return Promise.resolve();
    const power=this.port.readPower(),scope=sharedPowerWriteScope(power),operation=sharedPowerOperationKey(power);
    const statusAdmission=downloadStatusAdmission(power);
    if(!this.port.ready()||!this.port.workAllowed()||!scope||power?.scopeReadbackPending||this.statusDeniedAdmission===statusAdmission){
      if(retryWakeRead)this.wakeReadDeferred=true;
      return Promise.resolve();
    }
    if(this.reading)return this.reading;
    this.statusDeniedAdmission=undefined;
    const deferred=this.wakeReadDeferred;
    this.wakeReadDeferred=null;
    if(retryWakeRead||deferred!==null)this.wakeStatusPending=true;
    retryWakeRead ||= deferred===true;
    this.wakeProgressRevision=0;
    const read=this.readAbort=new AbortController();
    const current=()=>{
      const live=this.port.readPower();
      return this.readAbort===read&&this.active&&!this.suspended&&this.port.workAllowed()&&!live?.scopeReadbackPending&&sharedPowerOperationKey(live)===operation;
    };
    const readStatus=async(retry:boolean):Promise<void>=>{
      this.wakeReadCanRetry=retry;
      // An original retry started here also services a queued notice.
      const retryStatus=()=>{this.wakeStatusFollowup=false;return readStatus(false);};
      const observation=this.acceptedNativeStates;
      const mayRetry=()=>retry&&current()&&this.port.ready()&&this.port.workAllowed()&&observation===this.acceptedNativeStates;
      const preserveReadNeed=()=>{if(this.readAbort===read&&observation===this.acceptedNativeStates)this.wakeStatusPending=true;};
      let state:MediaDownloadState;
      try{state=await this.port.invoke<MediaDownloadState>('gameMedia.downloads',{powerScope:scope}, {signal:read.signal,timeoutMs:5000});}
      catch(error){
        if(error instanceof IpcRemoteError&&error.message==='media-power-transition'){
          preserveReadNeed();
          if(current()){
            this.statusDeniedAdmission=statusAdmission;
            if(this.wakeStatusPending&&downloadStatusAdmission(this.port.readPower())!==statusAdmission)
              this.wakeStatusFollowup=true;
          }
          return;
        }
        if(!current()){
          preserveReadNeed();return;
        }
        // The admitted boundary can replace one lost status read, using the
        // same cancellation scope. Never replay a queued download command.
        if(mayRetry())await retryStatus();
        return;
      }
      if(!current()){preserveReadNeed();return;}
      // An explicit Native checkpoint result owns its existing recovery rules.
      // Only an unresolved transport read can be repaired by the next notice.
      if(downloadReadUnavailable(state)&&!(state.reason==='queue-unreadable'&&mayRetry()))this.wakeStatusPending=false;
      const progressOvertookReply=mayRetry()&&!downloadReadUnavailable(state)&&
        this.wakeProgressRevision>Math.max(Number(state.statusRevision)||0,this.authoritativeRevision);
      this.accept(state,observation,true);
      if(progressOvertookReply&&current()){
        this.wakeStatusPending=true;
        await retryStatus();
        return;
      }
      // Native can report a transient checkpoint failure in a successful IPC response.
      if(state.phase==='deferred'&&state.reason==='queue-unreadable'&&mayRetry()){
        await retryStatus();
        return;
      }
      if(current())this.reconcileInterruptedConfiguration(state);
    };
    const pending=readStatus(retryWakeRead).catch(()=>{/* Keep the last actual native reason. */}).finally(()=>{
      if(this.readAbort!==read)return;
      const currentAtSettlement=current()&&this.statusDeniedAdmission!==downloadStatusAdmission(this.port.readPower());
      const followup=this.wakeStatusPending&&this.wakeStatusFollowup;
      this.readAbort=null;this.reading=null;this.wakeStatusFollowup=false;
      if(followup)void this.refresh();
      this.armStartupCheck();
      if(currentAtSettlement&&!this.reading&&this.configurationInterrupted&&!this.suspended&&this.port.workAllowed())this.scheduleRetry(()=>{void this.refresh();});
    });
    this.reading=pending;return pending;
  }
  accept(state:MediaDownloadState,observation?:number,scopedStatusRead=false){
    const incoming=Number(state.statusRevision||0),known=Math.max(this.authoritativeRevision,Number(this.state.statusRevision||0)),unavailable=downloadReadUnavailable(state);
    if(incoming>0&&incoming<known||incoming===0&&known>0&&!unavailable)return;
    if(unavailable){
      if(observation!==undefined&&observation!==this.acceptedNativeStates)return;
      const key=JSON.stringify(state);if(downloadReadUnavailable(this.state)&&this.state.reason===state.reason&&this.readFailureKey===key)return;
      // Unversioned failures are diagnostic projections. Keep known counts for
      // the existing recovery owner, but never turn them into active progress.
      this.authoritativeRevision=known;this.readFailureKey=key;
      this.display({...this.state,...state,statusRevision:state.statusRevision,activeCount:0,current:state.current,resourcePauseReason:state.resourcePauseReason});return;
    }
    // A duplicate push can be queued before sleep. Only this scope's own
    // status read can confirm an unchanged revision.
    if(incoming>0&&(incoming>known||scopedStatusRead))this.wakeStatusPending=false;
    if(incoming>0&&incoming===known&&!downloadReadUnavailable(this.state))return;
    if(incoming===0&&JSON.stringify(state)===JSON.stringify(this.state))return;
    this.authoritativeRevision=Math.max(known,incoming);++this.acceptedNativeStates;this.readFailureKey='';
    this.display(state);
  }
  subscribe(listener:()=>void){this.listeners.add(listener);return()=>{this.listeners.delete(listener);};}
  watchCompleted(refresh:()=>void){
    // The first readable status restores persisted counts. The startup media
    // snapshot already covers them; only transitions need another snapshot.
    let completed=this.acceptedNativeStates||downloadReadUnavailable(this.state)?Number(this.state.completed||0):undefined;
    return this.subscribe(()=>{
      // Keep reconciliation when the queue was unreadable at startup.
      if(downloadReadUnavailable(this.state)){completed??=0;return;}
      const next=Number(this.state.completed||0),changed=completed!==undefined&&next!==completed;
      completed=next;
      if(changed)refresh();
    });
  }
  policy(reason:string,playback30Idle=false){if(this.pause===reason&&this.playback30Idle===playback30Idle)return;this.pause=reason;this.playback30Idle=playback30Idle;if(!this.port.workAllowed()){this.cancelStartupCheck();this.cancelRetry();}this.sync();}
  private cancelRetry(){if(this.retry!==null)this.port.cancel(this.retry);this.retry=null;}
  private scheduleRetry(action:()=>void){
    if(this.retry!==null)return;
    const epoch=this.epoch;
    const delays=[1000,5000,20000],delay=delays[Math.min(this.failures++,delays.length-1)];
    const timer=this.port.schedule(()=>{
      if(this.retry!==timer)return;this.retry=null;
      if(this.active&&epoch===this.epoch)action();
    },delay);this.retry=timer;
  }
  sync(){
    if(!this.active||!this.port.ready())return;
    const power=this.port.readPower();
    if(power&&!isSharedPowerLifecycleAdmitted(power)){
      this.configurationDeferredByPower=true;
      return;
    }
    this.configurationDeferredByPower=false;
    if(this.configurationInterrupted)return;
    const args=this.configurationArgs();
    const signature=JSON.stringify(args);
    if(this.syncing){this.again=true;return;}
    if(signature===this.applied)return;
    if(this.retry!==null&&signature===this.submitted)return;
    if(signature!==this.submitted)this.failures=0;
    this.cancelRetry();this.submitted=signature;this.submittedPlayback30Idle ||= args.playback30Idle;this.syncing=true;const epoch=this.epoch,generation=this.commandGeneration,observation=this.acceptedNativeStates;
    const isCurrent=()=>this.active&&epoch===this.epoch&&generation===this.commandGeneration;
    void this.port.invoke<MediaDownloadState>('gameMedia.background',args,{timeoutMs:5000}).then(state=>{
      if(!isCurrent())return;
      this.applied=signature;this.configurationInterrupted=false;this.failures=0;this.accept(state,observation);
    }).catch(()=>{
      if(!isCurrent())return;
      this.applied='';
      if(observation===this.acceptedNativeStates)this.display({...this.state,phase:'deferred',reason:'host-unavailable'});
      // A synchronous observer can retire the command while handling the failure.
      if(!isCurrent()||!this.port.workAllowed())return;
      this.scheduleRetry(()=>this.sync());
    }).finally(()=>{
      if(epoch!==this.epoch)return;this.syncing=false;
      if(this.again){this.again=false;this.sync();}
    });
  }
  recheck():Promise<void>{
    if(!this.active||this.suspended||!this.port.ready()||!this.port.workAllowed()||!this.port.enabled()&&!(Number(this.state.manualUntil||0)>Date.now()))return Promise.resolve();
    const power=this.port.readPower(),scope=sharedPowerWriteScope(power),operation=sharedPowerOperationKey(power);
    if(!scope||!operation||power?.scopeReadbackPending)return Promise.resolve();
    if(this.checking)return this.checking;
    const epoch=this.epoch,generation=this.commandGeneration,observation=this.acceptedNativeStates;
    const isCurrent=()=>{
      const live=this.port.readPower();
      return this.active&&!this.suspended&&epoch===this.epoch&&generation===this.commandGeneration&&
        !live?.scopeReadbackPending&&sharedPowerOperationKey(live)===operation;
    };
    const pending=this.port.invoke<MediaDownloadState>('gameMedia.background',{recheck:true,powerScope:scope},{timeoutMs:5000}).then(state=>{
      if(!isCurrent())return;
      this.accept(state,observation);
      if(!isCurrent()||!this.port.workAllowed())return;
      // A newer push may already have superseded this return. Repair against
      // the accepted native state; equal revisions still repair a real mismatch.
      const current=this.state;
      if(downloadReadUnavailable(current))return;
      if(current.enabled!==this.port.enabled()||current.pauseReason!==this.pause||current.cpuThreshold!==this.port.threshold()){this.applied='';this.sync();}
    }).catch(()=>{if(isCurrent()&&observation===this.acceptedNativeStates)this.display({...this.state,phase:'deferred',reason:'host-unavailable'});}).finally(()=>{if(this.checking===pending)this.checking=null;});
    this.checking=pending;return pending;
  }
  private async manualCommand(args:{manual?:boolean;cancelManual?:boolean;expectedManualRequestId?:string}){
    if(!this.port.workAllowed()&&!args.cancelManual)throw Error(wallpaperPowerReason()||'wallpaper-power-paused');
    // The public cache can revoke admission before this owner's callback runs.
    const power=args.manual?this.port.readPower():null;
    const powerScope=sharedPowerWriteScope(power),powerKey=sharedPowerOperationKey(power),revision=power?.publicationRevision;
    if(args.manual&&(!this.active||this.suspended||!powerScope||!powerKey||power?.scopeReadbackPending||
        typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<0))
      throw Error('media-power-transition');
    const epoch=this.epoch,generation=this.commandGeneration,observation=this.acceptedNativeStates;
    const value=await this.port.invoke<ManualDownloadReply>('gameMedia.background',args.manual?
      {...args,powerScope,powerPublicationRevision:revision}:args,{timeoutMs:8000});
    if(args.manual){
      const live=this.port.readPower();
      if(!this.active||this.suspended||epoch!==this.epoch||generation!==this.commandGeneration||live?.scopeReadbackPending||
          sharedPowerOperationKey(live)!==powerKey||live?.publicationRevision!==revision)return value;
    }
    if(this.active&&!this.suspended&&epoch===this.epoch&&generation===this.commandGeneration){
      if(value?.manualReceipt!==undefined){
        const {manualReceipt:_,...status}=value;
        this.accept(status,observation);
      }else this.accept(value,observation);
    }
    return value;
  }
  requestNow(){return this.manualCommand({manual:true});}
  cancelManual(expectedManualRequestId:string){return this.manualCommand({cancelManual:true,expectedManualRequestId});}
  start(){
    if(this.active)return()=>{};
    this.active=true;this.statusDeniedAdmission=undefined;this.configurationInterrupted=this.configurationDeferredByPower=false;this.suspended=true;const epoch=++this.epoch;this.applied='';this.submitted='';this.failures=0;
    let observedOperation:string|undefined;
    let lastReusedProgressHint=0;
    const off=this.port.listen(state=>{
      const live=this.port.readPower();
      if(!this.active||epoch!==this.epoch||this.suspended||!observedOperation||
        sharedPowerOperationKey(live)!==observedOperation||live?.scopeReadbackPending)return;
      // Progress pushes have no sleep stamp. Even a higher revision can have
      // been queued before suspend while the current status read is still owed.
      if(this.wakeStatusPending||this.wakeReadDeferred!==null){
        const revision=state.statusRevision;
        // A progress notification can arrive ahead of a reply that sampled
        // earlier. Retain its revision only as a hint for the existing retry.
        if(this.readAbort&&Number.isSafeInteger(revision)&&typeof revision==='number'&&revision>this.wakeProgressRevision)
          this.wakeProgressRevision=revision;
        return;
      }
      if(live?.publicationAdmissionReused){
        // An unstamped push cannot identify which admission produced it.
        // Its revision can request a bounded read without publishing its payload.
        const revision=state.statusRevision;
        if(typeof revision==='number'&&Number.isSafeInteger(revision)&&
          revision>Math.max(lastReusedProgressHint,this.authoritativeRevision,Number(this.state.statusRevision)||0)&&
          !this.readAbort&&this.port.ready()&&this.port.workAllowed()&&this.statusDeniedAdmission!==downloadStatusAdmission(live)){
          lastReusedProgressHint=revision;
          void this.refresh(true);
        }
        return;
      }
      this.accept(state);
    });
    const power=subscribeWallpaperPowerChanged(blocked=>{
      const deferredWakeRead=this.wakeReadDeferred??(this.wakeStatusPending?this.readAbort!==null&&this.wakeReadCanRetry:null);
      const wakeStatusFollowup=this.wakeStatusFollowup;
      const old=this.detachReadScope();
      // Power source can interrupt a wake read without changing the sleep scope.
      this.wakeReadDeferred=deferredWakeRead;
      if(deferredWakeRead!==null){
        this.wakeStatusFollowup=wakeStatusFollowup;
      }
      try{
        this.retireCommandScope();
        if(blocked){this.cancelRetry();this.policy(wallpaperPowerReason());}
        else {this.policy('capacity-unavailable');void this.refresh();}
      }finally{old?.abort();}
    });
    const settings=()=>{this.sync();if(this.wakeReadDeferred!==null)void this.refresh();this.armStartupCheck();};
    const visible=()=>{if(typeof document==='undefined'||document.visibilityState!=='hidden')void this.refresh();};
    let powerPhase='',powerGeneration=0,powerKnown:boolean|undefined,powerAdmitted:boolean|undefined,powerNotificationSequence:number|undefined,powerSuspendSerial:number|undefined;
    let powerAdmissionRevision=0, wakeReadyRecheckUsed=false;
    const lifecycle=this.port.subscribePower(state=>{
      const admitted=!state.scopeReadbackPending&&isSharedPowerLifecycleAdmitted(state);
      const admissionRevision=state.admissionRevision??0,admissionChanged=admissionRevision!==powerAdmissionRevision;
      if(!this.active||epoch!==this.epoch)return;
      if(!admissionChanged&&powerPhase===state.phase&&powerGeneration===state.generation&&powerKnown===state.known&&powerAdmitted===admitted&&powerNotificationSequence===state.observedNotificationSequence&&powerSuspendSerial===state.suspendSerial){
        // A newer Ready can release a Native rejection without moving the operation scope.
        if(admitted&&this.wakeStatusPending&&!this.reading&&this.statusDeniedAdmission!==undefined&&
          this.statusDeniedAdmission!==downloadStatusAdmission(state))void this.refresh();
        return;
      }
      const readScopeChanged=admissionChanged||powerGeneration!==state.generation||powerAdmitted!==admitted||powerSuspendSerial!==state.suspendSerial;
      if(readScopeChanged){
        wakeReadyRecheckUsed=false;
        lastReusedProgressHint=0;
      }
      const notificationAdvanced=powerNotificationSequence!==undefined&&state.observedNotificationSequence!==undefined&&state.observedNotificationSequence>powerNotificationSequence;
      powerAdmissionRevision=admissionRevision;
      powerPhase=state.phase;powerGeneration=state.generation;powerKnown=state.known;powerAdmitted=admitted;powerNotificationSequence=state.observedNotificationSequence;powerSuspendSerial=state.suspendSerial;
      observedOperation=admitted?sharedPowerOperationKey(state):undefined;
      this.suspended=!admitted;
      const old=readScopeChanged?this.detachReadScope():null;
      try{
        // A notification-only advance retires replies, not the current retry deadline.
        this.retireCommandScope(admitted&&!readScopeChanged);
        // A new receipt may repair a lost status read before its fallback timer.
        // Leave the write retry deadline alone until Native confirms the policy.
        // Keep the existing transport deadline, but its old sequence cannot
        // publish a result or retry. Coalesce overtaking notices into one read.
        const recoverWakeStatus=admitted&&(this.wakeStatusPending||!!this.reading)&&notificationAdvanced;
        if(recoverWakeStatus&&this.reading)this.wakeStatusPending=true;
        if(recoverWakeStatus&&this.reading)this.wakeStatusFollowup=true;
        if(admitted&&(readScopeChanged||recoverWakeStatus&&!this.reading||this.configurationInterrupted&&!this.reading&&(this.retry===null||notificationAdvanced)))void this.refresh(readScopeChanged);
        if(admitted&&this.configurationDeferredByPower)this.sync();
      }finally{
        // Abort listeners can synchronously deliver newer power facts.
        old?.abort();
      }
    },{observeNotificationSequence:true,observeSuspendSerial:true,observePublicationRevision:true,onReadyRecheck:state=>{
      if(!this.active||epoch!==this.epoch||this.suspended||!this.wakeStatusPending||wakeReadyRecheckUsed||
        !this.port.ready()||!this.port.workAllowed()||state.scopeReadbackPending||!isSharedPowerLifecycleAdmitted(state)||
        state.generation!==powerGeneration||state.suspendSerial!==powerSuspendSerial||
        state.observedNotificationSequence!==powerNotificationSequence||(state.admissionRevision??0)!==powerAdmissionRevision)return;
      // Repeated confirmations of the same scope do not replenish this attempt.
      wakeReadyRecheckUsed=true;
      if(this.reading)this.wakeStatusFollowup=true;
      else void this.refresh();
    }});
    window.addEventListener('pageshow',visible);window.addEventListener('focus',visible);
    if(typeof document!=='undefined')document.addEventListener('visibilitychange',visible);
    window.addEventListener('ui-settings:changed',settings);window.addEventListener('ui-settings:loaded',settings);settings();
    return()=>{
      if(epoch!==this.epoch)return;
      this.active=false;
      this.configurationInterrupted=false;
      ++this.epoch;
      this.checking=null;
      const old=this.detachReadScope();
      try{
        this.syncing=false;
        this.again=false;
        this.cancelRetry();
        power();off();lifecycle();
        window.removeEventListener('pageshow',visible);
        window.removeEventListener('focus',visible);
        if(typeof document!=='undefined')document.removeEventListener('visibilitychange',visible);
        window.removeEventListener('ui-settings:changed',settings);
        window.removeEventListener('ui-settings:loaded',settings);
      }finally{old?.abort();}
    };
  }
}
export const gameMediaDownloads=new MediaDownloads();
export const backgroundDownloadEnabled=()=>getUiSetting('steamWallpaperBackgroundDownload');
