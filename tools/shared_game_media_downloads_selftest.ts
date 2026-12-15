import {strict as assert} from 'node:assert';
import {MediaDownloads,downloadDescription,downloadInterruptionReason,type MediaDownloadState} from '../src/bridge/gameMediaDownloads';
import {getSharedPowerLifecycle,getSharedPowerLifecycleDiagnostics,onSharedPowerLifecycle} from '../src/bridge/powerLifecycleState';
if(process.argv.includes('--public-power-case')) {await publicMediaPowerCases();} else {
const events=new EventTarget();Object.assign(globalThis,{window:events});
let checks=0;const check=(value:unknown,message:string)=>{checks++;assert.ok(value,message);};const tick=()=>new Promise(resolve=>setImmediate(resolve));
let ready=false,enabled=true,listen:((state:MediaDownloadState)=>void)|null=null,calls:any[]=[],pending:((state:MediaDownloadState)=>void)[]=[];
const service=new MediaDownloads({ready:()=>ready,enabled:()=>enabled,listen:callback=>{listen=callback;return()=>{listen=null;};},invoke:((command:string,args:any)=>{calls.push({command,args});return new Promise(resolve=>pending.push(resolve as any));}) as any});
const stop=service.start();check(calls.length===0,'no default-on startup before saved settings load');ready=true;events.dispatchEvent(new Event('ui-settings:loaded'));check(calls.length===1&&calls[0].args.enabled,'default-on applies once loaded');check(calls[0].args.cpuThreshold===15,'default threshold is fifteen percent');check(calls[0].args.pauseReason==='capacity-unavailable','capacity must be known before download');enabled=false;service.sync();service.policy('game-running');check(calls.length===1,'configuration requests coalesce behind one in-flight write');pending.shift()!({statusRevision:1,enabled:true});await tick();check(calls.length===2&&calls[1].args.enabled===false&&calls[1].args.pauseReason==='game-running','newest disabled setting and policy win');listen!({statusRevision:5,enabled:false,phase:'paused'});pending.shift()!({statusRevision:2,enabled:false,phase:'starting'});await tick();check(service.state.statusRevision===5,'older IPC response cannot overwrite newer event');check(downloadDescription(service.state).includes('已关闭'),'off label');enabled=true;service.policy('');check(calls.length===3&&calls[2].args.enabled,'policy resume reuses native queue');pending.shift()!({statusRevision:6,enabled:true,phase:'downloading',current:{name:'Fixture'},bytes:25,totalBytes:100,total:4,completed:1});await tick();check(downloadDescription(service.state).includes('25%'),'shared byte progress label');check(downloadDescription({enabled:true,phase:'completed',total:4,completed:4,remaining:0,unavailable:1}).includes('已跳过'),'no source is distinct from a downloaded video');check(downloadDescription({enabled:true,resourcePauseReason:'on-battery'}).includes('电池模式'),'battery stop label');check(downloadDescription({enabled:true,resourcePauseReason:'cpu-busy',cpuThreshold:30}).includes('30%'),'configured CPU pause label');check(downloadDescription({enabled:true,resourcePauseReason:'startup-protection'}).includes('30 秒'),'startup protection label');check(downloadInterruptionReason('media-network-read-failed').includes('网络'),'network interruption has a user reason');check(downloadInterruptionReason('worker-stalled').includes('无进展'),'stalled interruption has a user reason');stop();events.dispatchEvent(new Event('ui-settings:changed'));check(calls.length===3&&listen===null,'stop releases event subscriptions without polling');
check(downloadDescription({enabled:true,phase:'downloading',activeCount:10,parallelSlots:10,total:12,completed:2,bytes:1,totalBytes:4}).includes('正在下载 10 个'),'shared ten-lane status');
check(downloadDescription({enabled:true,phase:'downloading',activeCount:5,resumedBytes:8192}).includes('断点续传'),'verified partial is visible in main UI');
for(const [phase,label] of [['retrying','等待重试'],['requesting','正在重新请求']])for(const manual of [false,true]){
 const detail=downloadDescription({enabled:!manual,phase,activeCount:1,total:4,completed:1,remaining:3,current:{name:'Fixture'},...(manual?{manualUntil:Date.now()+60000,manualTotal:1,manualCompleted:0}:{})});
 check(detail.includes(label)&&detail.includes('Fixture')&&detail.includes(manual?'0 / 1':'1 / 4')&&!detail.includes('本轮已处理'),'active retry status and correct count for '+phase+' manual='+manual);
}
check(downloadInterruptionReason('media-staging-budget-full').includes('暂存'),'staging pause has a user reason');
{
 const sessionEnd:MediaDownloadState={enabled:true,phase:'completed',total:111,completed:109,remaining:2};
 check(downloadDescription(sessionEnd).includes('等待下载')&&!downloadDescription(sessionEnd).includes('本轮已处理'),'session completion cannot imply a drained queue');
 check(downloadDescription({...sessionEnd,pauseReason:'media-cache-budget-full'}).includes('自动壁纸缓存上限'),'retained work still reports its capacity pause');
 const drained={...sessionEnd,total:109,remaining:0};
 check(downloadDescription({...drained,catalogPending:true}).includes('正在准备本轮队列'),'pending discovery cannot borrow drained counters');
 check(!downloadDescription({...drained,remaining:undefined}).includes('本轮已处理'),'missing remaining counter is not evidence of completion');
 check(!downloadDescription({...drained,failed:1}).includes('本轮已处理'),'failed items cannot be hidden behind completion');
 check(downloadDescription(drained).includes('本轮已处理'),'settled counters still display completion');
}
for(const [reason,detail] of [['media-cache-budget-full','自动壁纸缓存上限'],['media-cache-budget-unknown','用量暂不可确认'],['media-disk-space-low','磁盘余量不足']]){
 check(downloadDescription({enabled:true,remaining:1,pauseReason:reason}).includes(detail),'preparation pause explains '+reason);
 check(downloadDescription({enabled:true,remaining:1,phase:'deferred',reason}).includes(detail),'worker pause explains '+reason);
 check(downloadDescription({enabled:true,remaining:1,phase:'deferred',pendingReason:reason,nextDueAt:Date.now()+20000}).includes(detail),'retry reports '+reason);
}
check(calls[0].args.catalog===false,'loaded production settings never request popular discovery');check(!downloadDescription({enabled:true,catalogStatus:'fetching'}).includes('热门榜'),'legacy catalog status does not display retired discovery');check(!downloadDescription({enabled:true,phase:'deferred',catalogStatus:'deferred'}).includes('热门榜'),'legacy catalog failure cannot block the local queue');
check(downloadInterruptionReason('media-video-selection-expired').includes('重新搜索'),'expired chosen video has an actionable status reason');check(downloadDescription({enabled:false,reason:'media-video-selection-expired',phase:'deferred'}).includes('重新搜索'),'auto-off does not hide selected video failure');check(downloadDescription({enabled:false,manualUntil:Date.now()+60000,manualTotal:1,manualCompleted:0,total:30,completed:20}).includes('0 / 1'),'selected request counts only its own target');
check(downloadDescription({enabled:true,pauseReason:'game-running',reason:'media-video-selection-expired',manualState:'deferred'}).includes('重新搜索'),'game pause does not hide a failed chosen-video request');
// Startup restores the persisted queue; its first count is not a completion.
{
 const owner=new MediaDownloads();let refreshes=0;
 const stopWatching=owner.watchCompleted(()=>{++refreshes;});
 owner.accept({statusRevision:1,completed:14});
 check(refreshes===0,'first persisted completion count only establishes the baseline');
 owner.accept({statusRevision:2,completed:14});
 owner.accept({statusRevision:3,checkpointReadable:false,completed:0});
 check(refreshes===0,'unchanged or unreadable status cannot refresh media');
 owner.accept({statusRevision:3,completed:15});
 check(refreshes===1,'a real completion after an unreadable status still refreshes media');
 owner.accept({statusRevision:4,completed:0});
 check(refreshes===2,'queue reset still refreshes media');
 stopWatching();owner.accept({statusRevision:5,completed:1});
 check(refreshes===2,'stopped observer does not refresh media');
 const stopLate=owner.watchCompleted(()=>{++refreshes;});
 owner.accept({statusRevision:6,completed:2});
 check(refreshes===3,'existing authoritative state is the baseline for a late observer');
 stopLate();
 const recovered=new MediaDownloads();let recoveryRefreshes=0;
 const stopRecovery=recovered.watchCompleted(()=>{++recoveryRefreshes;});
 recovered.accept({statusRevision:1,checkpointReadable:false});
 recovered.accept({statusRevision:1,completed:14});
 check(recoveryRefreshes===1,'recovery from an initially unreadable queue retains its reconciliation');
 stopRecovery();
}
// The existing coordinator must stop its actual deferred work, not just relabel it.
{
 let allowed=true,id=0;const timers=new Map<number,()=>void>(),submitted:any[]=[],returns:((v:any)=>void)[]=[];
 const owner=new MediaDownloads({workAllowed:()=>allowed,ready:()=>true,enabled:()=>true,listen:()=>()=>{},schedule:((fn:any)=>{timers.set(++id,fn);return id;}) as any,cancel:((token:number)=>timers.delete(token)) as any,invoke:((command:string,args:any)=>{submitted.push({command,args});return new Promise(resolve=>returns.push(resolve));}) as any});
 const startup={statusRevision:1,enabled:true,resourcePauseReason:'startup-protection',startupProtectionUntil:Date.now()+30000};
 const dispose=owner.start();returns.shift()!(startup);await tick();
 check(timers.size===0,'startup recovery must wait for public Ready');
 events.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:{known:true,phase:'ready',generation:1,hardwareWritesAllowed:true,notificationPending:false,publicationRevision:1,observedNotificationSequence:1,suspendSerial:0}}));
 check(submitted.at(-1)?.command==='gameMedia.downloads','public Ready rereads startup protection');
 returns.shift()!(startup);await tick();check(timers.size===1,'startup has one actual deferred check');
 allowed=false;owner.policy('wallpaper-on-battery');check(timers.size===0,'DC policy cancels existing startup timer');returns.shift()!({statusRevision:2,enabled:true,pauseReason:'wallpaper-on-battery',phase:'paused'});await tick();
 const before=submitted.length;await owner.refresh();await owner.recheck();check(submitted.length===before,'DC cannot issue read or self-heal IPC');await assert.rejects(()=>owner.requestNow(),/wallpaper-power/);checks++;check(submitted.length===before,'manual start cannot bypass DC');
 check(downloadDescription(owner.state).includes('离电关闭'),'native pause reason visible');
 allowed=true;owner.policy('capacity-unavailable');check(submitted.length===before+1,'AC retains original enabled preference');returns.shift()!({statusRevision:3,enabled:true,phase:'paused'});await tick();dispose();check(timers.size===0,'shutdown leaves no deferred checks');
}
{
 const timers:any[]=[];const owner=new MediaDownloads({workAllowed:()=>false,ready:()=>true,enabled:()=>true,listen:()=>()=>{},schedule:((fn:any)=>{timers.push(fn);return 1;}) as any,invoke:(async()=>{throw Error('unavailable');}) as any});const dispose=owner.start();await tick();check(timers.length===0,'unavailable native host cannot start a recurring retry on DC');dispose();
}
{
 const manual:MediaDownloadState={enabled:true,phase:'pending',manualUntil:Date.now()+60000,manualState:'requested',inventoryRequestId:'manual-current',inventoryReadyId:'old',inventoryAwaitUntil:Date.now()+10000,total:49,completed:49,remaining:0,workerPid:0,activeCount:0};
 check(downloadDescription(manual).includes('手动补齐中')&&downloadDescription(manual).includes('正在获取游戏清单'),'accepted manual inventory must not show a completed previous round');
 check(!downloadDescription(manual).includes('49 / 49'),'manual inventory preparation never borrows the previous completed counters');
 for(const reason of ['cpu-busy','cpu-unknown','cpu-recovering']){
  const label=downloadDescription({...manual,resourcePauseReason:reason,pauseReason:'game-running'});
  check(label.includes('手动补齐中')&&!label.includes('已暂停'),'manual feedback ignores only stale soft CPU and game pauses: '+reason);
 }
 check(downloadDescription({...manual,enabled:false}).includes('手动补齐中'),'accepted explicit manual round remains visible with automatic downloads off');
 for(const [reason,copy] of [['on-battery','电池模式'],['power-unknown','供电'],['startup-protection','启动保护']]){
  const label=downloadDescription({...manual,resourcePauseReason:reason});check(label.includes(copy)&&!label.includes('手动补齐中'),'manual feedback retains hard resource protection: '+reason);
 }
 for(const reason of ['battery-saver','low-battery','media-storage-unavailable','media-disk-space-low'])check(!downloadDescription({...manual,pauseReason:reason}).includes('手动补齐中'),'manual feedback retains hard policy pause: '+reason);
 check(downloadDescription({...manual,phase:'deferred',reason:'queue-unreadable'}).includes('暂不可读'),'unreadable diagnostic still precedes accepted manual feedback');
 check(downloadDescription({...manual,manualUntil:0,resourcePauseReason:'cpu-busy',remaining:1}).includes('CPU 占用'),'automatic work still displays CPU pause');
 check(downloadDescription({...manual,manualUntil:0,inventoryAwaitUntil:0,phase:'completed'}).includes('本轮已处理'),'settled automatic work still displays completion');
}
for(const reason of ['media-cache-budget-full','media-cache-budget-unknown']){
 const active={enabled:false,manualUntil:Date.now()+60000,manualSelectedCacheOverride:true,pauseReason:reason,current:{name:'Fixture'}};
 check(downloadDescription(active).includes('手动补齐中'),'scoped selection shows its live status at '+reason);
 check(downloadDescription({...active,resourcePauseReason:'media-disk-space-low'}).includes('磁盘余量不足'),'scoped cache exception preserves disk status');
}
console.log(JSON.stringify({ok:true,checks,scope:'production download coordinator; deterministic settings/IPC events, no native startup'}));
}

async function publicMediaPowerCases():Promise<void>{
 const args=process.argv.slice(2),names=['sequence-held-read','denial-ready','generation-change','metadata-only','startup-sequence','held-recheck','late-failure','stop','coalesced-ready','same-scope-readmission','reused-stamp-progress','recheck-observer-suspend'];
 const receiptOnly = args.length === 3 && args[2] === '--receipt-only';
 assert(args[0] === '--public-power-case' && (receiptOnly || (args.length === 4 && args[2] === '--out')));
 const selected=args[1];assert(selected==='all'||names.includes(selected),'Unknown public media power case');
 const {writeFileSync}=await import('node:fs');const {join,isAbsolute}=await import('node:path');
 if (!receiptOnly) assert(isAbsolute(args[3]));
 const results:any[]=[];const flush=async()=>{for(let i=0;i<100;i++)await Promise.resolve();};
 for(const name of selected==='all'?names:[selected]){
  const events=new EventTarget(),timers=new Map<number,{fn:()=>void,at:number}>(),calls:any[]=[],holds:any[]=[];let serial=0,now=0,hold=!['startup-sequence','recheck-observer-suspend','reused-stamp-progress'].includes(name);
  class Detail extends Event {detail:any;constructor(type:string,detail:any){super(type);this.detail=detail;}}
  const original={window:(globalThis as any).window,document:(globalThis as any).document,setTimeout:globalThis.setTimeout,clearTimeout:globalThis.clearTimeout};
  const state:any={known:true,phase:'ready',generation:100,hardwareWritesAllowed:true,inputReady:true,notificationPending:false,publicationRevision:1,observedNotificationSequence:1,suspendSerial:7};
  Object.assign(globalThis,{window:events,document:{visibilityState:'visible',addEventListener(){},removeEventListener(){}},setTimeout:(fn:()=>void,ms:number)=>{const id=++serial;timers.set(id,{fn,at:now+ms});return id;},clearTimeout:(id:number)=>timers.delete(id),__mediaPowerRead:()=>Promise.resolve({...state})});
  const startupDeadline=Date.now()+30000;let downloads=0,rechecks=0,statusRevision=20,completed=2;
  let push:((state:MediaDownloadState)=>void)|undefined;
  const invoke=async(command:string,args:any)=>{
   calls.push({command,args:{...args}});
   const status=command==='gameMedia.downloads',recheck=command==='gameMedia.background'&&args.recheck===true;
   if(status)downloads++;if(recheck)rechecks++;
   if(recheck&&name==='recheck-observer-suspend')return {statusRevision:30,enabled:false,phase:'paused',completed:2,remaining:1};
   if((status&&downloads===1&&name!=='held-recheck'||recheck&&name==='held-recheck')&&hold){return new Promise((resolve,reject)=>holds.push({resolve,reject}));}
   return {statusRevision,enabled:true,phase:'paused',completed,remaining:1,...(name==='startup-sequence'?{resourcePauseReason:'startup-protection',startupProtectionUntil:startupDeadline}:{})};
  };
  const owner=new MediaDownloads({workAllowed:()=>true,ready:()=>true,enabled:()=>true,threshold:()=>15,listen:listener=>{push=listener;return()=>{push=undefined;};},invoke:invoke as any,schedule:((fn:any,ms:any)=>globalThis.setTimeout(fn,ms)) as any,cancel:((id:any)=>globalThis.clearTimeout(id)) as any});
  let stop:(()=>void)|undefined,offEarlier:(()=>void)|undefined,error:any;
  const publish=async(patch:any)=>{Object.assign(state,patch);events.dispatchEvent(new Detail('ipc:power.lifecycleChanged',{...state}));await flush();};
  try{
   if(name==='same-scope-readmission')offEarlier=onSharedPowerLifecycle(snapshot=>{
    if(snapshot.notificationPending)void publish({notificationPending:false,publicationRevision:3});
   });
   stop=owner.start();await flush();assert.equal(downloads,1,'one initial public-admitted status read');
   if(name==='held-recheck'){
    await owner.refresh();void owner.recheck();await flush();assert.equal(rechecks,1);
    assert.deepEqual(calls.find(x=>x.args.recheck)?.args.powerScope,[100,7,1],'repair must carry its original Ready scope');
   }
   const startupDue=name==='startup-sequence'?[...timers.values()][0]?.at:null;const before=downloads,writes=calls.filter(x=>x.command==='gameMedia.background'&&!x.args.recheck).length;assert.equal(writes,1,'initial already-confirmed configuration replayed at first Ready');
   if(name==='recheck-observer-suspend'){
    const countWrites=()=>calls.filter(x=>x.command==='gameMedia.background'&&!x.args.recheck).length;
    const off=owner.subscribe(()=>{if(owner.state.statusRevision===30)void publish({phase:'suspended',suspendSerial:8,hardwareWritesAllowed:false,notificationPending:true,publicationRevision:2,observedNotificationSequence:2});});
    try{await owner.recheck();assert.equal(owner.state.statusRevision,30);assert.equal(countWrites(),writes,'synchronous Suspend invalidates the recheck before it can write policy');}finally{off();}
    await publish({phase:'ready',hardwareWritesAllowed:true,notificationPending:false,publicationRevision:3});
    await owner.recheck();await flush();assert.equal(countWrites(),writes+1,'a fresh recheck can repair the same mismatch after Ready');
    results.push({name,passed:true,downloads,rechecks,backgroundWrites:countWrites()});continue;
   }
   if(name==='reused-stamp-progress'){
    stop?.();stop=owner.start();await flush();
    assert.equal(getSharedPowerLifecycle()?.publicationAdmissionReused,true);
    assert.equal(downloads,before+1,'remount confirms status on the reused stamp');
    statusRevision=22;completed=3;
    push?.({statusRevision:22,completed:99});
    assert.equal(owner.state.completed,2,'queued push cannot publish after remount readback');
    await flush();assert.equal(owner.state.completed,3,'fresh read publishes actual progress');
    push?.({statusRevision:22,completed:99});await flush();
    assert.equal(downloads,before+2,'duplicate hint does not read twice');
    await publish({publicationRevision:2});
    push?.({statusRevision:23,completed:4});await flush();
    assert.equal(owner.state.completed,4,'a new Native stamp restores normal progress delivery');
    assert.equal(downloads,before+2);
    assert.equal(calls.filter(x=>x.command==='gameMedia.background').length,writes+1,'only explicit remount may submit configuration');
    results.push({name,passed:true,downloads});continue;
   }
   if(name==='stop') {stop();stop=undefined;await publish({publicationRevision:2,observedNotificationSequence:2});assert.equal(downloads,before);}
   else if(name==='metadata-only'){await publish({publicationRevision:2});assert.equal(downloads,before,'publication-only update must not duplicate healthy/held work');}
   else if(name==='generation-change'){hold=false;await publish({generation:101,publicationRevision:2,observedNotificationSequence:2});assert.equal(downloads,before+1,'new generation must not join retired read');}
   else if(name==='denial-ready'){
    await publish({notificationPending:true,hardwareWritesAllowed:false,publicationRevision:2,observedNotificationSequence:2});assert.equal(downloads,before,'denied public state must not issue status read');
    hold=false;await publish({notificationPending:false,hardwareWritesAllowed:true,publicationRevision:3});assert.equal(downloads,before+1,'same-generation Ready must continue with a fresh read');
   }else if(name==='same-scope-readmission'){
    hold=false;await publish({notificationPending:true,publicationRevision:2});
    assert.equal(downloads,before+1,'same-scope readmission must replace the held status read');
    await publish({publicationRevision:4});
    assert.equal(downloads,before+1,'ordinary publication must not repeat the status read');
   }else if(name==='coalesced-ready'){
    hold=false;await publish({publicationRevision:2,suspendSerial:8});
    assert.equal(downloads,before+1,'same-generation Ready with a new suspend serial must replace the held status read');
    await publish({publicationRevision:3,inputReady:false});
    await publish({publicationRevision:4,suspendSerial:7});
    assert.equal(downloads,before+1,'duplicate and delayed pre-suspend Ready must not start another read');
   }else if(name==='late-failure'){
    hold=false;await publish({publicationRevision:2,observedNotificationSequence:2,suspendSerial:8});
    assert.equal(downloads,before+1,'new suspend scope must replace the read that will fail late');
   }else {hold=false;await publish({publicationRevision:2,observedNotificationSequence:2});assert.equal(downloads,before,'a sequence-only notice retains the old transport deadline without accepting its result');}
   if(name==='startup-sequence'){assert.equal(timers.size,1,'one original startup observation timer');assert.equal([...timers.values()][0].at,startupDue,'sequence change moved the original startup deadline');}
   assert.equal(calls.filter(x=>x.command==='gameMedia.background'&&!x.args.recheck).length,writes,'power observation must not replay background policy writes');
   if(!['metadata-only','stop','sequence-held-read'].includes(name))assert.equal(owner.state.completed,2,'current read must publish before old return');
   for(const held of holds.splice(0)){if(name==='late-failure')held.reject(Error('retired read failed'));else held.resolve({statusRevision:99,enabled:true,phase:'downloading',completed:name==='sequence-held-read'?3:99});}await flush();
      if(!['metadata-only','stop'].includes(name))assert.equal(owner.state.completed,2,'new read publishes and retired return never overwrites it');
   if(name==='sequence-held-read'){
    assert.equal(downloads,before+1,'one current follow-up replaces the settled stale read');
    assert.deepEqual(calls.filter(x=>x.command==='gameMedia.downloads').map(x=>x.args.powerScope),[[100,7,1],[100,7,2]]);
   }
   if(name==='held-recheck'){await owner.recheck();assert.equal(rechecks,2,'new explicit recheck must not retain previous checking promise');}
   results.push({name,passed:true,downloads,rechecks,backgroundWrites:writes});
  }catch(e){error=e;results.push({name,passed:false,error:String(e),downloads,rechecks});}
  finally{
   for(const held of holds.splice(0))held.resolve({statusRevision:1});await flush();stop?.();offEarlier?.();await flush();
   assert.equal(getSharedPowerLifecycleDiagnostics().subscriberCount,0,'shared subscriber returned');assert.equal(timers.size,0,'all public and consumer timers returned');
   Object.assign(globalThis,{window:original.window,document:original.document,setTimeout:original.setTimeout,clearTimeout:original.clearTimeout});delete(globalThis as any).__mediaPowerRead;
  }
  if(error)break;
 }
 const result={ok:results.length>0&&results.every(x=>x.passed),cases:results,scope:'actual MediaDownloads+actual public power source;memory-only IPC/settings/wallpaper facts and logical timers;no native/network/installed application',realDownloads:0,realPolicyWrites:0};
 if (!receiptOnly) writeFileSync(join(args[3],'MEDIA-POWER-RESULT.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify(result));
 if (!result.ok) process.exitCode=1;
}

async function publicMediaIpcCase(name:any,f:any){
 const check=(value:any,why:string)=>assert.ok(value,why);
 if(name==='policy-failure-observer-suspend')f.queueStatus({});
 await f.start();
 const writes=()=>f.messages.filter((x:any)=>x.cmd==='gameMedia.background'&&Object.hasOwn(x.args,'enabled'));
 const manual=()=>f.messages.filter((x:any)=>x.cmd==='gameMedia.background'&&x.args.manual===true);
 if(name==='settings-during-suspend'){
  const settings=async (enabled:boolean)=>{f.enabled=enabled;f.bus.dispatchEvent(new Event('ui-settings:changed'));await f.flush();};
  check(writes().length===1&&f.native.enabled===true,'initial policy has settled');
  await f.publish({phase:'suspended',hardwareWritesAllowed:false,notificationPending:true,publicationRevision:2,suspendSerial:1,observedNotificationSequence:2});
  await settings(false);await settings(true);await settings(false);
  check(writes().length===1,'settings edits must not write background policy during public suspend');
  await f.publish({phase:'ready',hardwareWritesAllowed:true,notificationPending:false,publicationRevision:3,suspendSerial:0,observedNotificationSequence:1});
  check(writes().length===1,'a delayed Ready from before suspend must not consume the edit');
  await f.publish({phase:'ready',hardwareWritesAllowed:true,notificationPending:false,publicationRevision:4,suspendSerial:1,observedNotificationSequence:2});
  check(writes().length===2&&writes()[1].args.enabled===false&&f.native.enabled===false,'current Ready sends just the latest saved policy');
  await f.publish({publicationRevision:5,observedNotificationSequence:3});
  check(writes().length===2&&manual().length===0,'later notifications do not replay the edit');
 }else if(name==='read-abort-reentrant-ready'){
  const reads=()=>f.messages.filter((x:any)=>x.cmd==='gameMedia.downloads');
  check(writes().length===1&&f.service.state.enabled===true,'initial policy has settled');
  f.dropStatus(2);
  f.onReadAbort(()=>{
   f.enabled=false;f.bus.dispatchEvent(new Event('ui-settings:changed'));
   void f.publish({phase:'ready',hardwareWritesAllowed:true,notificationPending:false,publicationRevision:3,suspendSerial:1,observedNotificationSequence:2});
  });
  void f.service.refresh();const obsolete=reads().at(-1);
  await f.publish({phase:'suspended',hardwareWritesAllowed:false,notificationPending:true,publicationRevision:2,suspendSerial:1,observedNotificationSequence:2});
  check(writes().length===2&&writes()[1].args.enabled===false,'nested Ready sends the latest saved policy once');
  check(f.service.state.enabled===false,'outer Suspend must not retire the nested Ready policy acknowledgement');
  f.reply(obsolete,{result:{...f.native,enabled:true,statusRevision:f.native.statusRevision+1}});
  f.reply(reads().at(-1),{result:{...f.native}});await f.flush();await f.advance(60000);
  check(f.service.state.enabled===false&&writes().length===2&&manual().length===0,'late status must not revive old work or cause a replay');
 }else if(name==='pending-ingress-replaces-lost-power-read'){
  const reads=(cmd:string)=>f.messages.filter((x:any)=>x.cmd===cmd);
  const initialPower=reads('power.lifecycle').length,initialStatus=reads('gameMedia.downloads').length;
  const initialCommands=reads('gameMedia.background').length;
  await f.publish({publicationRevision:2,suspendSerial:1,observedNotificationSequence:2});
  const beforeIngress=reads('gameMedia.downloads').length;
  check(beforeIngress===initialStatus+1,'establish an admitted range with an explicit suspend serial');
  f.dropPowerRead();await f.requestPowerRead();
  const old=reads('power.lifecycle').at(-1);
  check(reads('power.lifecycle').length===initialPower+1,'old public read is posted and its reply is absent');
  f.dropPowerRead();
  await f.publish({publicationRevision:3,observedNotificationSequence:3,notificationPending:true,hardwareWritesAllowed:false});
  check(reads('power.lifecycle').length===initialPower+2,'new pending ingress must post a replacement before the old timeout');
  check(reads('gameMedia.downloads').length===beforeIngress,'pending ingress cannot reopen the consumer');
  const current=reads('power.lifecycle').at(-1);
  const ready={known:true,phase:'ready',generation:100,suspendSerial:1,publicationRevision:4,
   observedNotificationSequence:3,notificationPending:false,hardwareWritesAllowed:true,inputReady:true};
  f.native.statusRevision++;f.native.completed=8;
  f.setPower(ready);f.reply(current,{result:ready});await f.flush();
  check(reads('gameMedia.downloads').length===beforeIngress+1&&f.service.state.completed===8,'replacement read alone resumes current download observation');
  f.reply(old,{result:{...ready,publicationRevision:99,observedNotificationSequence:2}});await f.flush();
  check(reads('gameMedia.downloads').length===beforeIngress+1&&reads('gameMedia.background').length===initialCommands,
   'old reply cannot replay observation or background commands');
 }else if(name==='wake-status-ac-after-ready'){
  const reads=()=>f.messages.filter((x:any)=>x.cmd==='gameMedia.downloads').length;
  const initial=reads();
  f.holdPolicyOnStatusLoss=true;
  await f.wallpaperBlocked(true);
  await f.publish({phase:'suspended',hardwareWritesAllowed:false,notificationPending:true,publicationRevision:2,suspendSerial:1,observedNotificationSequence:2});
  await f.publish({phase:'ready',hardwareWritesAllowed:true,notificationPending:false,publicationRevision:3});
  check(reads()===initial,'Ready cannot read while wallpaper admission is blocked');
  f.dropStatus(1);
  await f.wallpaperBlocked(false);
  check(reads()===initial+1,'AC return starts one read in the admitted sleep scope');
  f.native.statusRevision++;f.native.completed=7;
  await f.advance(5000);
  check(reads()===initial+2&&f.service.state.completed===7,'AC return must preserve the original bounded wake read retry');
  await f.advance(30000);
  check(reads()===initial+2&&manual().length===0,'recovered status leaves no polling or manual replay');
  await f.wallpaperBlocked(true);
  await f.publish({publicationRevision:4,suspendSerial:2,observedNotificationSequence:3});
  await f.publish({phase:'suspended',hardwareWritesAllowed:false,notificationPending:true,publicationRevision:5,suspendSerial:3,observedNotificationSequence:4});
  await f.wallpaperBlocked(false);
  check(reads()===initial+2,'AC return during a newer suspend cannot start the old wake read');
  await f.publish({phase:'ready',hardwareWritesAllowed:true,notificationPending:false,publicationRevision:6});
  check(reads()===initial+3,'new Ready starts only its own status read');
  f.dropStatus(1);
  await f.publish({publicationRevision:7,suspendSerial:4,observedNotificationSequence:5});
  const lost=f.messages.filter((x:any)=>x.cmd==='gameMedia.downloads').at(-1);
  await f.wallpaperBlocked(true);
  f.reply(lost,{result:{...f.native,statusRevision:100,completed:100}});await f.flush();
  check(reads()===initial+4&&f.service.state.completed!==100,'blocked power retires the in-flight wake reply');
  f.dropStatus(1);
  await f.wallpaperBlocked(false);
  check(reads()===initial+5,'AC return restarts the interrupted read');
  f.native.statusRevision++;f.native.completed=8;
  await f.advance(35000);
  check(reads()===initial+6&&f.service.state.completed===8,'the interrupted first read keeps its unused retry');
  f.holdPolicyOnStatusLoss=false;
  f.dropStatus(2);
  await f.publish({publicationRevision:8,suspendSerial:5,observedNotificationSequence:6});
  await f.advance(40000);
  check(reads()===initial+8,'the original retry has already started');
  await f.wallpaperBlocked(true);
  f.dropStatus(1);
  await f.wallpaperBlocked(false);
  await f.advance(45000);
  check(reads()===initial+9&&manual().length===0,'AC return cannot renew an already spent retry or replay a manual command');
  const commands=()=>f.messages.filter((x:any)=>x.cmd==='gameMedia.background').length;
  f.dropStatus(2);
  await f.publish({publicationRevision:9,suspendSerial:6,observedNotificationSequence:7});
  await f.advance(50000);
  await f.requestPowerRead();
  check(reads()===initial+11,'same-scope confirmation waits behind the final wake status attempt');
  await f.wallpaperBlocked(true);
  f.dropStatus(1);
  await f.wallpaperBlocked(false);
  check(reads()===initial+12,'AC replaces the interrupted attempt without starting the queued recheck early');
  f.native.statusRevision++;f.native.completed=9;
  await f.advance(55000);
  check(reads()===initial+13&&f.service.state.completed===9,'an interrupted final status attempt must keep its queued confirmation until the AC replacement settles');
  const afterRecovery=commands();
  await f.requestPowerRead();await f.advance(65000);
  check(reads()===initial+13&&commands()===afterRecovery&&manual().length===0,'recovered status does not poll or replay commands');
  f.holdPolicyOnStatusLoss=true;
  f.dropStatus(2);
  await f.publish({publicationRevision:10,suspendSerial:7,observedNotificationSequence:8});
  await f.advance(75000);
  check(reads()===initial+15,'both original wake reads have timed out before the power source changes');
  await f.wallpaperBlocked(true);
  check(reads()===initial+15,'wallpaper admission still blocks status reads');
  f.dropStatus(1);
  await f.wallpaperBlocked(false);
  check(f.heldPolicy?.args.pauseReason==='capacity-unavailable','AC policy can acknowledge without new download progress');
  f.native.pauseReason=f.heldPolicy.args.pauseReason;
  f.reply(f.heldPolicy,{result:{...f.native}});await f.flush();
  await f.advance(80000);
  check(reads()===initial+16,'AC refresh cannot renew the original retry');
  f.native.statusRevision++;f.native.completed=10;
  const beforeRecheck=commands();
  await f.requestPowerRead();
  check(reads()===initial+17&&f.service.state.completed===10,'Ready recheck must recover the timed-out wake status across AC/DC');
  await f.requestPowerRead();await f.advance(110000);
  check(reads()===initial+17&&commands()===beforeRecheck&&manual().length===0,'recovered status settles without polling or replaying commands');
 }else if(name==='wake-status-read-lost'){
  const reads=()=>f.messages.filter((x:any)=>x.cmd==='gameMedia.downloads');
  const commands=()=>f.messages.filter((x:any)=>x.cmd==='gameMedia.background').length;
  const originalReads=reads().length,originalCommands=commands();
  f.native.statusRevision++;f.native.completed=2;f.dropStatus(1);
  await f.publish({publicationRevision:2,suspendSerial:1,observedNotificationSequence:2});
  check(reads().length===originalReads+1,'merged Ready must read the current download state');
  const lost=reads().at(-1);
  await f.advance(4999);check(reads().length===originalReads+1,'do not replace a live read before its timeout');
  await f.advance(5000);
  check(reads().length===originalReads+2&&f.service.state.completed===2,'lost first wake read must recover without a progress push or another Ready');
  f.reply(lost,{result:{...f.native,statusRevision:99,completed:99}});await f.flush();
  check(f.service.state.completed===2,'late reply to timed-out read overwrote current progress');
  f.dropStatus(2);await f.publish({publicationRevision:3,suspendSerial:2,observedNotificationSequence:3});
  await f.advance(10000);check(reads().length===originalReads+4,'a new suspend serial has one independent read retry');
  await f.publish({publicationRevision:4,observedNotificationSequence:3});
  await f.advance(30000);check(reads().length===originalReads+4,'second failure or a duplicate wake must not create polling');
  f.native.statusRevision++;f.native.completed=3;
  await f.publish({publicationRevision:5,observedNotificationSequence:4});
  check(reads().length===originalReads+5&&f.service.state.completed===3,'new admitted notice must recover the exhausted status read');
  await f.publish({publicationRevision:6,observedNotificationSequence:5});
  check(reads().length===originalReads+5,'a repaired status must not leave future read demand');
  f.dropStatus(1);await f.publish({publicationRevision:7,suspendSerial:3,observedNotificationSequence:6});
  const superseded=reads().at(-1);
  await f.publish({phase:'suspended',notificationPending:true,hardwareWritesAllowed:false,publicationRevision:8,suspendSerial:4,observedNotificationSequence:7});
  await f.advance(35000);check(reads().length===originalReads+6,'new suspend must cancel the pending read and its retry');
  f.native.statusRevision++;f.native.completed=4;
  await f.publish({phase:'ready',notificationPending:false,hardwareWritesAllowed:true,publicationRevision:9});
  f.reply(superseded,{result:{...f.native,statusRevision:100,completed:100}});await f.flush();
  check(reads().length===originalReads+7&&f.service.state.completed===4,'new Ready must recover independently and reject the old reply');
  f.dropStatus(2);await f.publish({publicationRevision:10,suspendSerial:5,observedNotificationSequence:8});
  await f.advance(40000);
  check(reads().length===originalReads+9,'the original wake retry is now in flight');
  f.native.statusRevision++;f.native.completed=5;
  await f.publish({publicationRevision:11,observedNotificationSequence:9});
  await f.publish({publicationRevision:12,observedNotificationSequence:10});
  await f.advance(44999);
  check(reads().length===originalReads+9,'new notices must not interrupt a live read');
  await f.advance(45000);
  check(reads().length===originalReads+10&&f.service.state.completed===5,'notices received during a lost read must coalesce into one follow-up');
  await f.publish({publicationRevision:13,observedNotificationSequence:10});
  await f.advance(70000);
  check(reads().length===originalReads+10,'the follow-up must consume the notice without polling');
  f.dropStatus(1);await f.publish({publicationRevision:14,suspendSerial:6,observedNotificationSequence:11});
  const successful=reads().at(-1);
  await f.publish({publicationRevision:15,observedNotificationSequence:12});
  f.native.statusRevision++;f.native.completed=6;
  f.reply(successful,{result:{...f.native}});await f.flush();
  check(reads().length===originalReads+12&&f.service.state.completed===6,'the old response releases the transport; only a fresh read satisfies the notice');
  f.dropStatus(1);await f.publish({publicationRevision:16,suspendSerial:7,observedNotificationSequence:13});
  await f.publish({publicationRevision:17,observedNotificationSequence:14});
  await f.publish({phase:'suspended',notificationPending:true,hardwareWritesAllowed:false,publicationRevision:18,suspendSerial:8,observedNotificationSequence:15});
  await f.advance(80000);
  check(reads().length===originalReads+13,'new suspend discards the queued follow-up with the old read');
  check(commands()===originalCommands,'status recovery must not recheck the queue or replay configuration or manual work');
 }else if(name==='checkpoint-scope-retirement'){
  const reads=()=>f.messages.filter((x:any)=>x.cmd==='gameMedia.downloads');
  const baseline=reads().length;
  f.dropStatus(1);void f.service.refresh();await f.flush();
  const old=reads().at(-1);
  await f.publish({publicationRevision:2,observedNotificationSequence:2});
  await f.publish({publicationRevision:3,observedNotificationSequence:3});
  f.reply(old,{result:{...f.native,statusRevision:900,completed:900}});await f.flush();
  check(f.service.state.completed!==900,'late checkpoint overwrote current state after a same-generation sequence advance');
  check(reads().length===baseline+2,'superseding notices should coalesce into exactly one fresh checkpoint read');
  assert.deepEqual(Array.from(old.args.powerScope),[100,0,1]);
  assert.deepEqual(Array.from(reads().at(-1).args.powerScope),[100,0,3]);
  f.dropStatus(1);const denied=f.service.refresh();await f.flush();
  f.reply(reads().at(-1),{error:'media-power-transition'});await denied;
  f.bus.dispatchEvent(new Event('pageshow'));await f.flush();
  check(reads().length===baseline+3,'explicit Native retirement must not retry or reacquire the same scope on focus');
  f.native.statusRevision++;f.native.completed=8;
  await f.publish({publicationRevision:4});
  check(reads().length===baseline+4&&f.service.state.completed===8,'a new Ready publication repairs the retired checkpoint in the same scope');
  assert.deepEqual(Array.from(reads().at(-1).args.powerScope),[100,0,3]);
  await f.publish({publicationRevision:5});
  check(reads().length===baseline+4,'another publication does not reread a healthy checkpoint');
  f.dropStatus(1);const overtaken=f.service.refresh();await f.flush();
  const older=reads().at(-1);
  await f.publish({publicationRevision:6});
  check(reads().length===baseline+5,'healthy held transport keeps its original deadline');
  f.reply(older,{error:'media-power-transition'});await overtaken;await f.flush();
  check(reads().length===baseline+6,'a late denial from the old publication repairs under the newer Ready');
  f.pushDownloadStatus({...f.native,statusRevision:++f.native.statusRevision,completed:9});await f.flush();
  check(f.service.state.completed===9&&writes().length===1,'passive current progress remains usable without replaying policy');
 }else if(name==='wake-status-ready-recheck'){
  const reads=()=>f.messages.filter((x:any)=>x.cmd==='gameMedia.downloads').length;
  const commands=()=>f.messages.filter((x:any)=>x.cmd==='gameMedia.background').length;
  const initial=reads(),originalCommands=commands();
  f.dropStatus(2);
  await f.publish({publicationRevision:2,suspendSerial:1,observedNotificationSequence:2});
  await f.advance(10000);
  check(reads()===initial+2,'the initial wake read and its original retry both timed out');
  f.native.statusRevision++;f.native.completed=3;
  await f.requestPowerRead();
  check(reads()===initial+3&&f.service.state.completed===3,'same-scope Ready confirmation recovers the missing wake status');
  await f.requestPowerRead();
  check(reads()===initial+3,'healthy status is not read again on confirmation');
  f.dropStatus(3);
  await f.publish({publicationRevision:3,suspendSerial:2,observedNotificationSequence:3});
  await f.advance(20000);
  await f.requestPowerRead();
  await f.advance(25000);
  await f.requestPowerRead();
  check(reads()===initial+6,'repeated same-scope confirmation does not renew the spent retry');
  await f.publish({phase:'suspended',notificationPending:true,hardwareWritesAllowed:false,publicationRevision:4,suspendSerial:3,observedNotificationSequence:4});
  await f.requestPowerRead();
  check(reads()===initial+6&&commands()===originalCommands,'Suspend cannot reopen status or replay a command');
 }else if(name==='wake-status-duplicate-push'){
  const reads=()=>f.messages.filter((x:any)=>x.cmd==='gameMedia.downloads').length;
  const initial=reads(),originalWrites=writes().length;
  const preSleep={...f.native};
  f.dropStatus(2);
  await f.publish({publicationRevision:2,suspendSerial:1,observedNotificationSequence:2});
  await f.advance(10000);
  check(reads()===initial+2,'original wake read and its bounded retry must have expired');
  f.pushDownloadStatus(preSleep);await f.flush();
  // This queued push was produced before suspend but its revision is newer
  // than the renderer's last observed revision.
  f.pushDownloadStatus({...preSleep,statusRevision:preSleep.statusRevision+1,completed:2});await f.flush();
  check(f.service.state.completed===preSleep.completed,'newer queued pre-sleep push must await scoped readback');
  f.native.statusRevision++;f.native.completed=3;
  await f.publish({publicationRevision:3,observedNotificationSequence:3});
  check(reads()===initial+3&&f.service.state.completed===3,'duplicate pre-sleep push must not satisfy the wake read debt');
  await f.publish({publicationRevision:4,suspendSerial:2,observedNotificationSequence:4});
  check(reads()===initial+4,'current scope must read even if Native progress has not changed');
  await f.publish({publicationRevision:5,observedNotificationSequence:5});
  await f.advance(40000);
  check(reads()===initial+4&&writes().length===originalWrites&&manual().length===0,'a current equal-revision read settles recovery without replay or polling');
  f.pushDownloadStatus({...f.native,statusRevision:++f.native.statusRevision,completed:4});await f.flush();
  check(f.service.state.completed===4&&reads()===initial+4,'passive progress resumes after scoped readback');
  const olderRead={...f.native};
  f.dropStatus(1);
  await f.publish({publicationRevision:6,suspendSerial:3,observedNotificationSequence:6});
  const overtaken=f.messages.filter((x:any)=>x.cmd==='gameMedia.downloads').at(-1);
  f.native.statusRevision++;f.native.completed=5;
  f.pushDownloadStatus({...f.native});await f.flush();
  check(f.service.state.completed===4,'push alone must not publish during wake read');
  f.dropStatus(1);
  f.reply(overtaken,{result:olderRead});await f.flush();
  const retry=f.messages.filter((x:any)=>x.cmd==='gameMedia.downloads').at(-1);
  assert.deepEqual(Array.from(retry.args.powerScope),[100,3,6]);
  f.pushDownloadStatus({...f.native,statusRevision:f.native.statusRevision+1,completed:99});await f.flush();
  check(f.service.state.completed===4,'unscoped progress remains unconfirmed while the retry is in flight');
  f.reply(retry,{result:{...f.native}});await f.flush();
  check(f.service.state.completed===5&&reads()===initial+6,'new progress overtaking the wake reply requires one current read');
  check(writes().length===originalWrites&&manual().length===0,'progress hint cannot submit a command');
 }else if(name==='wake-status-checkpoint-unreadable'){
  const reads=()=>f.messages.filter((x:any)=>x.cmd==='gameMedia.downloads').length;
  const commands=()=>f.messages.filter((x:any)=>x.cmd==='gameMedia.background').length;
  const originalReads=reads(),originalCommands=commands();
  const unavailable={enabled:false,phase:'deferred',reason:'queue-unreadable',checkpointReadable:false,workerPid:0};
  f.native.statusRevision++;f.native.completed=2;f.queueStatus(unavailable);
  await f.publish({publicationRevision:2,suspendSerial:1,observedNotificationSequence:2});
  check(reads()===originalReads+2&&f.service.state.completed===2,'a transiently unreadable checkpoint must recover within the existing one-read wake retry');
  f.queueStatus(unavailable,unavailable);
  await f.publish({publicationRevision:3,suspendSerial:2,observedNotificationSequence:3});
  check(reads()===originalReads+4&&f.service.state.reason==='queue-unreadable','a second unreadable result must remain visible without further reads');
  await f.publish({publicationRevision:4,observedNotificationSequence:4});await f.advance(30000);
  check(reads()===originalReads+4,'a duplicate wake or expired retry must not poll the checkpoint');
  const upgrade={...unavailable,reason:'media-download-checkpoint-upgrade-required'};
  f.queueStatus(upgrade);
  await f.publish({publicationRevision:5,suspendSerial:3,observedNotificationSequence:5});
  check(reads()===originalReads+5&&f.service.state.reason===upgrade.reason,'a checkpoint format requiring upgrade is not a transient read failure');
  check(commands()===originalCommands,'checkpoint read recovery must not submit configuration, recheck or download commands');
 }else if(name==='policy-reply-older-than-progress'){
  check(writes().length===1&&f.heldPolicy===writes()[0],'initial policy response remains in flight');
  f.pushDownloadStatus({statusRevision:5,enabled:true,phase:'completed',total:1,completed:1,remaining:0});
  await f.flush();
  check(f.service.state.statusRevision===5&&f.service.state.completed===1,'current Ready accepts the completed download notification');
  f.reply(f.heldPolicy,{result:{...f.native,statusRevision:2,enabled:true,phase:'starting',completed:0}});
  await f.flush();
  check(f.service.state.statusRevision===5&&f.service.state.completed===1&&f.service.state.phase==='completed',
    'late configuration response cannot replace the completed download with starting');
  check(writes().length===1,'the old response does not restart the configuration request');
 }else if(name==='policy-lost-return'||name==='policy-remote-failure'){
  check(writes().length===1,'one original in-flight configuration');await f.publish({publicationRevision:2,observedNotificationSequence:2});
  check(writes().length===1,'a current snapshot must not replay an unknown transaction immediately');
  if(name==='policy-lost-return'){await f.advance(4999);check(writes().length===1,'original5s response clock was shortened');await f.advance(5000);}
  else {f.reply(f.heldPolicy,{error:'original Native configure rejected before commit'});await f.flush();}
  check(writes().length===2,'interrupted desired configuration remained stranded after its original IPC terminal');
  check(f.service.state.enabled===true,'current saved preference did not recover through original sync owner');
  f.reply(f.heldPolicy,{result:{statusRevision:99,enabled:false,pauseReason:'obsolete',cpuThreshold:5}});await f.flush();check(f.service.state.enabled===true,'late retired policy receipt overwrote current state');
 }else if(name==='policy-retry-deadline'){
  f.reply(f.heldPolicy,{error:'current original failure'});await f.flush();await f.advance(100);await f.publish({publicationRevision:2,observedNotificationSequence:2});
  await f.advance(600);await f.publish({publicationRevision:3,observedNotificationSequence:3});
  await f.advance(999);check(writes().length===1,'notification shortened original retry');await f.advance(1000);check(writes().length===2,'notification reset original retry deadline');
 }else if(name==='policy-failure-observer-suspend'){
  let suspended=false;
  const off=f.service.subscribe(()=>{
   if(suspended||f.service.state.reason!=='host-unavailable')return;
   suspended=true;
   void f.publish({phase:'suspended',notificationPending:true,hardwareWritesAllowed:false,publicationRevision:2,observedNotificationSequence:2,suspendSerial:1});
  });
  f.reply(f.heldPolicy,{error:'current original failure'});await f.flush();off();
  check(suspended,'failure observer did not publish the public suspend');
  check(!f.hasConsumerTimerAt(1000),'retired command rearmed its retry after public suspend');
  await f.advance(1000);check(writes().length===1,'old retry submitted a policy during suspend');
  await f.publish({phase:'ready',notificationPending:false,hardwareWritesAllowed:true,publicationRevision:3,observedNotificationSequence:2,suspendSerial:1});
  check(writes().length===2&&f.service.state.enabled===true,'current Ready could not recover the saved policy once');
 }else if(name==='policy-retry-revoked-by-sleep'){
  f.reply(f.heldPolicy,{error:'current original failure'});await f.flush();await f.advance(100);
  await f.publish({phase:'suspended',notificationPending:true,hardwareWritesAllowed:false,publicationRevision:2,observedNotificationSequence:2,suspendSerial:1});
  await f.advance(1000);check(writes().length===1,'sleep failed to cancel the pending retry');
  await f.publish({phase:'ready',notificationPending:false,hardwareWritesAllowed:true,publicationRevision:3,observedNotificationSequence:2,suspendSerial:1});
  check(writes().length===2&&f.service.state.enabled===true,'current Ready could not recover the original saved policy');
 }else if(name==='policy-denied-terminal'){
  await f.publish({notificationPending:true,hardwareWritesAllowed:false,publicationRevision:2,observedNotificationSequence:2});await f.advance(5000);check(writes().length===1,'denied public scope automatically reasserted configuration');await f.publish({notificationPending:false,hardwareWritesAllowed:true,publicationRevision:3});check(writes().length===2&&f.service.state.enabled===true,'Ready after old terminal did not recover saved configuration');
 }else if(name==='policy-read-confirms-same-intent'){
  f.native.enabled=true;f.native.statusRevision++;await f.publish({publicationRevision:2,observedNotificationSequence:2});await f.advance(5000);
  f.bus.dispatchEvent(new Event('ui-settings:changed'));await f.flush();check(writes().length===1,'fresh exact matching Native state was not consumed as the same original policy confirmation');
 }else if(name==='policy-read-crosses-notice'){
  const reads=()=>f.messages.filter((x:any)=>x.cmd==='gameMedia.downloads');
  const originalReads=reads().length;
  f.native.enabled=true;f.native.statusRevision++;f.dropStatus(1);
  await f.publish({publicationRevision:2,observedNotificationSequence:2});
  const retained=reads().at(-1);
  check(reads().length===originalReads+1&&writes().length===1,'revoked configuration reply must trigger one status read');
  await f.publish({publicationRevision:3,observedNotificationSequence:3});
  check(reads().length===originalReads+1,'notification-only advance keeps the old deadline, without making its result current');
  f.reply(retained,{result:{...f.native}});await f.flush();
  await f.advance(5000);
  check(f.service.state.enabled===true&&writes().length===1&&manual().length===0,'admitted matching read must confirm without replaying work');
  check(reads().length===originalReads+2,'only the fresh confirmation may settle configuration and leave no retry behind');
 }else if(name==='policy-read-timeout-new-notice'){
  const reads=()=>f.messages.filter((x:any)=>x.cmd==='gameMedia.downloads').length;
  const originalReads=reads();
  f.native.enabled=true;f.native.statusRevision++;f.dropStatus(1);
  await f.publish({publicationRevision:2,observedNotificationSequence:2});
  check(reads()===originalReads+1&&writes().length===1,'retired configuration must start one read without writing');
  await f.advance(5000);
  await f.publish({publicationRevision:3,observedNotificationSequence:2});
  check(reads()===originalReads+1,'publication-only update must leave the read retry deadline alone');
  await f.publish({publicationRevision:4,observedNotificationSequence:3});
  check(reads()===originalReads+2&&f.service.state.enabled===true,'new admitted notice must repair the timed-out read without waiting for the timer');
  await f.advance(60000);
  check(reads()===originalReads+2&&writes().length===1&&manual().length===0,'matching read must cancel fallback without replaying the configuration or manual work');
 }else if(name==='policy-latest-setting'){
  f.enabled=false;f.bus.dispatchEvent(new Event('ui-settings:changed'));await f.flush();await f.publish({publicationRevision:2,observedNotificationSequence:2});
  check(writes().length===1,'latest OFF bypassed the original unknown-completion wait');await f.advance(5000);
  check(writes().length===2&&writes()[1].args.enabled===false,'latest OFF was lost behind old ON transaction');check(f.service.state.enabled===false,'latest saved OFF did not win');
 }else if(name==='policy-confirmed-then-queued-notice'||name==='policy-confirmed-then-queued-sleep'){
  const asleep=name.endsWith('-sleep');
  f.native.enabled=true;f.native.statusRevision++;
  await f.publish({publicationRevision:2,observedNotificationSequence:2});
  check(f.service.state.enabled===true&&writes().length===1,'Native read must acknowledge the original ON while its IPC is held');
  f.enabled=false;f.bus.dispatchEvent(new Event('ui-settings:changed'));await f.flush();
  check(writes().length===1,'queued OFF must wait for the original IPC');
  await f.publish({publicationRevision:3,observedNotificationSequence:3,...(asleep?{phase:'suspended',hardwareWritesAllowed:false,notificationPending:true,suspendSerial:1}:{})});
  await f.advance(4999);check(writes().length===1,'public invalidation cannot bypass the original IPC deadline');
  await f.advance(5000);
  if(asleep){
   check(writes().length===1,'ending the old wait while suspended must not post OFF');
   await f.publish({publicationRevision:4,phase:'ready',hardwareWritesAllowed:true,notificationPending:false});
  }
  check(writes().length===2&&writes()[1].args.enabled===false,'latest queued OFF must survive the public boundary');
  check(f.service.state.enabled===false,'only the current configuration may publish after handoff');
  f.reply(f.heldPolicy,{result:{...f.native,statusRevision:99,enabled:true}});await f.flush();
  await f.publish({publicationRevision:5,observedNotificationSequence:4});await f.advance(60000);
  check(writes().length===2&&f.service.state.enabled===false&&manual().length===0,'a retired reply and healthy notice must not replay config or manual work');
 }else if(name==='manual-start-across-suspend'){
  await f.publish({phase:'suspended',hardwareWritesAllowed:false,notificationPending:true,publicationRevision:2,suspendSerial:1,observedNotificationSequence:2});
  const denied=f.service.requestNow().then(()=>false,()=>true);await f.flush();
  check(manual().length===0,'wallpaper preference cannot permit a new manual batch during public suspend');
  check(await denied,'the blocked start must finish without waiting for IPC');
  const cancelling=f.service.cancelManual('old-batch');await f.flush();
  const cancel=f.messages.find((x:any)=>x.cmd==='gameMedia.background'&&x.args.cancelManual===true);
  check(cancel?.args.expectedManualRequestId==='old-batch','explicit cancellation retains its exact request during public suspend');
  f.reply(cancel,{result:{...f.native,manualReceipt:{action:'cancel',requestId:'old-batch'}}});await cancelling;
  await f.publish({phase:'ready',hardwareWritesAllowed:true,notificationPending:false,publicationRevision:3,suspendSerial:0,observedNotificationSequence:1});
  check(await f.service.requestNow().then(()=>false,()=>true),'stale Ready cannot permit a start');
  await f.publish({phase:'ready',hardwareWritesAllowed:true,notificationPending:false,publicationRevision:4,suspendSerial:1,observedNotificationSequence:2});
  check(manual().length===0,'Ready does not replay the denied start');
  const current=f.service.requestNow();await f.flush();check(manual().length===1,'only a new explicit start is sent after current Ready');
  check(manual()[0].args.powerPublicationRevision===4&&manual()[0].args.powerScope[1]===1&&manual()[0].args.powerScope[2]===2,'manual IPC carries the click publication and scope');
  const receipt={...f.native,manualReceipt:{action:'start',requestId:'new-batch'}};
  f.reply(manual()[0],{result:receipt});check(await current===receipt,'new explicit start returns the Native receipt');
 }else if(name==='manual-timeout'){
  const old=f.service.requestNow().then((v:any)=>({v}),(error:any)=>({error}));await f.flush();const request=manual()[0];await f.publish({publicationRevision:2,observedNotificationSequence:2});
  await f.advance(7999);check(manual().length===1,'manual action replayed before original8s expiry');await f.advance(8000);const ended=await old;
  check(ended.error?.code==='IPC_TIMEOUT','actual IPC timeout classification missing');check(manual().length===1,'unknown manual completion automatically replayed');
  f.reply(request,{result:{statusRevision:99,enabled:true,manualState:'requested'}});await f.flush();check(f.service.state.manualState===undefined,'late timed-out manual receipt changed current state');
  const next=f.service.requestNow();await f.flush();check(manual().length===2,'new explicit manual confirmation could not enter');const value={...f.native,statusRevision:f.native.statusRevision+1,manualState:'requested'};f.reply(manual()[1],{result:value});check(await next===value,'current explicit caller lost its actual receipt');
 }else if(name==='manual-reply-crosses-notification'){
  const old=f.service.requestNow();await f.flush();const request=manual()[0];await f.publish({publicationRevision:2,observedNotificationSequence:2});const value={...f.native,statusRevision:99,manualState:'old-requested'};f.reply(request,{result:value});check(await old===value,'caller must retain original Native manual receipt');await f.flush();check(f.service.state.manualState===undefined&&manual().length===1,'retired manual receipt crossed scope or replayed itself');
 }else if(name==='stop-bridge-loss'){
  f.stop();f.rejectAllPending('fixture WebView loss');await f.flush();await f.publish({publicationRevision:2,observedNotificationSequence:2});check(writes().length===1,'stopped transaction recreated background writes');
 }else throw Error('Unknown actual IPC case');
 return {name,passed:true,policyRequests:writes().length,manualRequests:manual().length,commands:f.messages.length};
}
