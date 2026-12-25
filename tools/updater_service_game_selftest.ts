import assert from 'node:assert/strict';
import { APP_VERSION } from '../src/version';
const parts=APP_VERSION.split('.').map(Number),v=(n:number)=>parts[0]+'.'+parts[1]+'.'+(parts[2]+n),sha='E'.repeat(64);
let receive:(event:{data:any})=>void=()=>{},now=1000000000,timerId=0,manifest={version:v(1),sha256:sha};
const timers=new Map<number,{at:number;fn:()=>unknown}>(),calls:{id:number;cmd:string;args:any}[]=[];
const listeners=new Set<()=>void>();const game={known:false,game:null as any,listeners};
(globalThis as any).__updaterGameFixture=game;
const realSet=globalThis.setTimeout,realClear=globalThis.clearTimeout,realNow=Date.now;
(globalThis as any).setTimeout=(fn:()=>unknown,ms:number)=>{timers.set(++timerId,{at:now+ms,fn});return timerId;};
(globalThis as any).clearTimeout=(id:number)=>timers.delete(id);Date.now=()=>now;
Object.defineProperty(globalThis,'navigator',{value:{onLine:true},configurable:true});
class FixtureEvent extends Event{detail:unknown;constructor(type:string,init:{detail?:unknown}){super(type);this.detail=init.detail;}}
(globalThis as any).CustomEvent=FixtureEvent;
Object.assign(globalThis,{document:Object.assign(new EventTarget(),{visibilityState:'visible',createElement:()=>({content:{}})})});
let rejectActivity=false,holdActivityPolicy=false,rejectNextIdle=0,failNextActivityPolicy=0;
let holdNextActivityPolicy=false;const heldActivityPolicy:((fail?:boolean)=>void)[]=[];
let holdNextIdleAdmission=false;const heldIdleAdmissions:(()=>void)[]=[];
let holdPowerRead=false;const heldPowerReads:(()=>void)[]=[];
let pending:any=null,native:any={phase:'idle',downloadActive:false},gate=false;
const retiredToggleOnly=process.argv.includes('--retired-toggle');
let settleToggle: (()=>void)|undefined;
const initializationResumeOnly=process.argv.includes('--power-initialization-resume');
const coldInitializationOnly=process.argv.includes('--power-initialization-cold');
if(coldInitializationOnly)holdPowerRead=true;
const powerSequenceOnly=process.argv.includes('--power-sequence');
const powerActivityReadmissionOnly=process.argv.includes('--power-activity-readmission');
const powerCacheResumeOnly=process.argv.includes('--power-cache-resume');
const powerAdoptedResumeOnly=process.argv.includes('--power-adopted-resume');
const powerManifestResumeOnly=process.argv.includes('--power-manifest-resume');
const powerInitialManifestResumeOnly=process.argv.includes('--power-initial-manifest-resume');
const initialPower={phase:'ready',generation:1,known:true,hardwareWritesAllowed:true,publicationRevision:1,suspendSerial:1,observedNotificationSequence:1};
let power={...initialPower};
let holdState=false,stateReads=0;const heldState:((value:any)=>void)[]=[];
const heldCache:{result(value:unknown):void;error(text:string):void}[]=[];
let manifestDenial='';let holdManifest=false;const heldManifest:((value:unknown)=>void)[]=[];
let holdTargetSave=false;const heldTargetSaves:((value:boolean)=>void)[]=[];
const policy={enabled:true,bootId:'fixture-boot',lastNotifiedBoot:'',failureCount:0,nextCheckAt:0};
const win=new EventTarget() as any;
// The imported TDP observer uses the window scheduler. Keep its unrelated
// timers out of the updater's fake clock and shutdown accounting.
const windowTimers=new Map<number,()=>unknown>();let windowTimerId=0;
win.setTimeout=(callback:()=>unknown)=>{windowTimers.set(++windowTimerId,callback);return windowTimerId;};
win.clearTimeout=(id:number)=>windowTimers.delete(id);
win.chrome={webview:{addEventListener(_name:string,fn:typeof receive){receive=fn;},postMessage(req:any){if(typeof req.id!=='number')return;calls.push(req);queueMicrotask(()=>{
 const result=(value:any)=>receive({data:{id:req.id,result:value}}),error=(text:string)=>receive({data:{id:req.id,error:text}});
 if(req.cmd==='power.lifecycle'){
  const snapshot=retiredToggleOnly||initializationResumeOnly||coldInitializationOnly||powerSequenceOnly||powerActivityReadmissionOnly||powerCacheResumeOnly||powerAdoptedResumeOnly||powerManifestResumeOnly||powerInitialManifestResumeOnly?power:initialPower;
  if(holdPowerRead)heldPowerReads.push(()=>result(snapshot));else result(snapshot);
 }
 else if(req.cmd==='app.updatePredownloadActivity'){
  const reject=rejectActivity||(req.args.idle&&rejectNextIdle>0&&rejectNextIdle-- >0);
  gate=!reject&&req.args.known&&req.args.idle;
  if(req.args.idle&&holdNextIdleAdmission){holdNextIdleAdmission=false;heldIdleAdmissions.push(()=>result(!reject));}
  else result(!reject);
 }
 else if(req.cmd==='app.updatePredownloadSet'){
  policy.enabled=req.args.enabled;
  if(retiredToggleOnly)settleToggle=()=>error('Background update scope expired after commit');
  else result({...policy});
 }
 else if(req.cmd==='app.updatePredownloadRead'){
  assert.equal(Number.isSafeInteger(req.args.powerPublicationRevision),true);
  assert.equal(req.args.powerScope?.length,3);
  if(failNextActivityPolicy>0){--failNextActivityPolicy;error('fixture policy read failed');}
  else if(holdNextActivityPolicy){holdNextActivityPolicy=false;const saved={...policy};heldActivityPolicy.push(fail=>fail?error('fixture held policy read failed'):result(saved));}
  else if(!holdActivityPolicy)result({...policy});
 }
 else if(req.cmd==='app.updatePredownloadSchedule'){
  assert.equal(Number.isSafeInteger(req.args.powerPublicationRevision),true);
  assert.equal(req.args.powerScope?.length,3);
  policy.failureCount=req.args.failureCount;policy.nextCheckAt=req.args.nextCheckAt;result(true);
 }
 else if(req.cmd==='app.updateState'){++stateReads;if(initializationResumeOnly&&stateReads===1&&!holdState)error('fixture state read failed');else if(holdState||powerAdoptedResumeOnly&&stateReads===2)heldState.push(result);else result({...native});}
 else if(req.cmd==='app.checkUpdate'){if(req.args.background!==false)assert.ok(gate&&game.known&&!game.game,'game must admit manifest IO');
  if(manifestDenial){error(manifestDenial);return;}
  if(holdManifest)heldManifest.push(result);else result(manifest);}
 else if(req.cmd==='app.updatePredownloadTarget'&&powerManifestResumeOnly){
  if(holdTargetSave)heldTargetSaves.push(result);else result(true);
 }
 else if(req.cmd==='app.downloadUpdate'){
  assert.ok(gate&&game.known&&!game.game,'game must admit package IO');
  if(req.args.cacheOnly){if(powerCacheResumeOnly||powerAdoptedResumeOnly)heldCache.push({result,error});else error('Verified cached update package is unavailable');return;}
  pending=req;native={...req.args,phase:'downloading',stage:'download',downloadActive:true,activeDownloadOperation:req.args.operationId};
 }else if(req.cmd==='app.cancelUpdateDownload'){
  result(true);if(pending){const old=pending;pending=null;native={...native,phase:'failed',downloadActive:false,activeDownloadOperation:''};receive({data:{id:old.id,error:'Background download paused'}});}
 }else throw Error('FORBIDDEN '+req.cmd);
});}}};(globalThis as any).window=win;
const flush=async()=>{for(let i=0;i<100;i++)await Promise.resolve();};
async function advance(ms:number){const end=now+ms;let wakes=0;for(;;){const due=[...timers].filter(([,v])=>v.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!due)break;assert(++wakes<1000,'service timer storm');now=due[1].at;timers.delete(due[0]);void due[1].fn();await flush();}now=end;await flush();return wakes;}
function observe(known:boolean,running:boolean){game.known=known;game.game=running?{pid:77,processCreated:'fixture-77'}:null;for(const listener of listeners)listener();}
let checks=0;function check(label:string,fn:()=>void){fn();checks++;console.log('PASS '+label);}
try{
 const {startUpdatePredownload}=await import('../src/bridge/updatePredownloadService');
 const {updatePredownloadState}=await import('../src/bridge/updatePredownload');
 const idleTimersOnly=process.argv.includes('--idle-timers');
 if(process.argv.includes('--manual-priority')){
  const m=await import('../src/bridge/updateManager');
  const {updateGameNotice}=await import('../src/bridge/updateActivityNotice');
  const checksSent=()=>calls.filter(c=>c.cmd==='app.checkUpdate');
  const schedules=()=>calls.filter(c=>c.cmd==='app.updatePredownloadSchedule');
  policy.failureCount=4;policy.nextCheckAt=now+3600000;
  const service=startUpdatePredownload();await flush();await advance(15000);
  manifest={version:APP_VERSION,sha256:sha};
  assert.equal(await m.checkFromUpdatePage(APP_VERSION),true);
  check('unknown game is not a game notice and cannot block a manual request',()=>{
   assert.equal(updateGameNotice('check'),'');assert.equal(checksSent().at(-1)?.args.background,false);
   assert.equal(m.updateSnapshot.phase,'latest');assert.equal((game as any).refreshes,undefined);
  });
  observe(true,true);await flush();await advance(1000);
  assert.equal(await m.checkFromUpdatePage(APP_VERSION),true);
  check('a real target names the game without confirmation or automatic manifest IO',()=>{
   assert.match(updateGameNotice('check'),/游戏正在运行.*77.*手动检查将继续/);
   assert.match(updateGameNotice('install'),/YMCC 会重启/);
   assert.match(updatePredownloadState.message,/游戏正在运行/);assert.equal(checksSent().length,2);
   assert.equal(checksSent().at(-1)?.args.background,false);assert.equal((game as any).refreshes,undefined);
  });
  manifestDenial='UPDATE_BACKGROUND_PAUSED:observation';
  observe(true,false);await flush();await advance(1000);
  check('old failure deadline yields, expired idle evidence does not add an hour or contaminate manual status',()=>{
   assert.equal(checksSent().length,3);assert.equal(schedules().length,0);assert.equal(policy.failureCount,4);
   assert.equal(m.updateSnapshot.phase,'latest');assert.equal(m.updateSnapshot.error,'');
   assert.doesNotMatch(updatePredownloadState.message,/游戏正在运行|失败/);
   assert.equal(updatePredownloadState.phase,'paused');assert.equal((game as any).refreshes,1);
  });
  manifestDenial='';holdManifest=true;await advance(1000);
  assert.equal(heldManifest.length,1);assert.equal(m.backgroundChecking.value,true);
  const old=checksSent().at(-1)!;
  holdManifest=false;
  assert.equal(await m.checkFromUpdatePage(APP_VERSION),true);
  receive({data:{id:old.id,error:'Background update paused for game activity'}});await flush();
  check('a manual click owns its own wire and the late automatic reply cannot overwrite it',()=>{
   assert.equal(checksSent().at(-1)?.args.background,false);assert.equal(m.updateSnapshot.phase,'latest');
   assert.equal(m.backgroundChecking.value,false);assert.equal(schedules().length,0);assert.equal(m.updateSnapshot.error,'');
  });
  manifestDenial='UPDATE_MANIFEST_UNAVAILABLE';await advance(31000);
  check('real background outage has independent bounded retry and does not overwrite a manual result',()=>{
   assert.equal(schedules().length,1);assert.equal(policy.failureCount,5);assert(policy.nextCheckAt<=now+900000);
   assert.equal(m.updateSnapshot.phase,'latest');assert.match(updatePredownloadState.message,/更新服务器/);
  });
  manifestDenial='';manifest={version:v(1),sha256:sha};
  await advance(900000);assert(pending);
  const transfer=pending.args.operationId;
  assert.equal(await m.checkFromUpdatePage(APP_VERSION),true);
  check('manual read during predownload retains the single cache owner',()=>{
   assert.equal(checksSent().at(-1)?.args.background,false);assert.equal(m.updateSnapshot.operationId,transfer);
   assert.equal(m.updateSnapshot.phase,'downloading');assert.match(m.transferCheck.message,/服务器最新版本/);
   assert.equal(calls.filter(c=>c.cmd==='app.downloadUpdate').length,1);
  });
  // The same manual read may discover a new release. Native then fences
  // the obsolete background transfer even if JS has not probed a successor.
  manifest={version:v(2),sha256:'B'.repeat(64)};
  const priorJob=pending!;
  assert.equal(await m.checkFromUpdatePage(APP_VERSION),true);
  check('a newer manual manifest is only queued while the old writer is live',()=>{
   assert.equal(m.updateSnapshot.operationId,transfer);
   assert.equal(calls.filter(c=>c.cmd==='app.downloadUpdate').length,1);
   assert.equal(pending,priorJob);
  });
  pending=null;
  receive({data:{id:priorJob.id,error:'Background download paused'}});await flush();
  check('native retirement after a newer manual manifest releases a single successor, not stale A',()=>{
   assert.equal(m.updateInfo.value?.version,v(2));
   assert.equal(m.updateSnapshot.version,v(2));
   assert.notEqual(m.updateSnapshot.operationId,transfer);
   assert.equal(calls.filter(c=>c.cmd==='app.downloadUpdate').length,2);
   assert.equal(calls.filter(c=>c.cmd==='app.downloadUpdate').at(-1)?.args.version,v(2));
  });
  receive({data:{event:'update.progress',data:{operationId:transfer,phase:'downloaded',version:v(1),percent:100}}});
  check('retired ready event cannot republish the previous package',()=>{
   assert.equal(m.updateSnapshot.phase,'downloading');assert.equal(m.updateSnapshot.version,v(2));
  });
  service.stop();await flush();
 }else if(retiredToggleOnly){
  const {setUpdatePredownloadEnabled}=await import('../src/bridge/updatePredownload');
  const {captureSharedPowerPublicationPermit}=await import('../src/bridge/powerLifecycleState');
  observe(true,false);
  const service=startUpdatePredownload();
  const requests=(command:string)=>calls.filter(r=>r.cmd===command);
  const publish=(patch:Partial<typeof power>)=>{
   power={...power,...patch,publicationRevision:power.publicationRevision+1};
   receive({data:{event:'power.lifecycleChanged',data:power}});
  };
  try{
   await flush();
   const permit=captureSharedPowerPublicationPermit();assert.ok(permit);
   const toggle=setUpdatePredownloadEnabled(false,permit);await flush();
   check('durable OFF dispatch carries the original Ready publication',()=>{
    assert.equal(policy.enabled,false);assert.equal(updatePredownloadState.enabled,true);
    assert.equal(requests('app.updatePredownloadSet').length,1);
    assert.deepEqual(requests('app.updatePredownloadSet')[0].args,{enabled:false,...permit.wire});
   });
   publish({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:2,observedNotificationSequence:2});
   await flush();settleToggle?.();
   const accepted=await toggle;
   check('retired receipt does not report success or publish an old error',()=>{
    assert.equal(accepted,false);assert.notEqual(updatePredownloadState.phase,'failed');
   });
   const reads=requests('app.updatePredownloadRead').length;
   await advance(1000);
   check('suspended service does not read the durable policy or start transfer',()=>{
    assert.equal(requests('app.updatePredownloadRead').length,reads);
    assert.equal(requests('app.checkUpdate').length,0);
   });
   publish({phase:'ready',hardwareWritesAllowed:true,generation:2,observedNotificationSequence:3});
   await flush();await advance(1000);
   check('fresh Ready reads persisted OFF without write replay or network work',()=>{
    assert.equal(updatePredownloadState.enabled,false);
    assert.equal(requests('app.updatePredownloadSet').length,1);
    assert.equal(requests('app.checkUpdate').length,0);assert.equal(requests('app.downloadUpdate').length,0);
    assert.ok(requests('app.updatePredownloadRead').slice(reads).some(r=>r.args.powerPublicationRevision===power.publicationRevision&&r.args.powerScope?.join(':')==='2:2:3'));
   });
   const replay=await setUpdatePredownloadEnabled(true,permit);
   check('an old input permit cannot be rebound to the new Ready scope',()=>{
    assert.equal(replay,false);assert.equal(permit.current(),false);
    assert.equal(requests('app.updatePredownloadSet').length,1);
   });
  }finally{service.stop();await flush();}
 }else if(coldInitializationOnly){
  const {ensureUpdateManager}=await import('../src/bridge/updateManager');
  const timeout=process.argv.includes('--timeout');
  holdPowerRead=true;
  const first=ensureUpdateManager();
  const concurrent=ensureUpdateManager();
  await flush();
  check('cold initialization waits for the first authoritative power snapshot',()=>{
   assert(heldPowerReads.length>0);
   assert.equal(stateReads,0);
  });
  if(timeout){
   await advance(5000);
   const outcome=await Promise.all([first,concurrent]);
   check('missing first snapshot retires the shared wait without a state read',()=>{
    assert.deepEqual(outcome,[false,false]);
    assert.equal(stateReads,0);
   });
  }
  power={...initialPower,generation:3,suspendSerial:4,observedNotificationSequence:6,publicationRevision:8};
  holdPowerRead=false;
  receive({data:{event:'power.lifecycleChanged',data:power}});
  await flush();
  const initialized=timeout?await ensureUpdateManager():await first&&await concurrent;
  check('first Ready authorizes exactly one state read with its original power stamp',()=>{
   assert.equal(initialized,true);
   assert.equal(stateReads,1);
   const {args}=calls.find(call=>call.cmd==='app.updateState')!;
   assert.deepEqual(args.powerScope,[3,4,6]);
   assert.equal(args.powerPublicationRevision,8);
  });
  for(const release of heldPowerReads.splice(0))release();
  await flush();
  check('late initial shared readback does not replay state initialization',()=>assert.equal(stateReads,1));
 }else if(initializationResumeOnly){
  const {updateSnapshot}=await import('../src/bridge/updateManager');
  const interrupt=process.argv.includes('--interrupt');
  observe(true,true);
  holdState=interrupt;
  native={operationId:'native-install',phase:'installing',stage:'install',installerActive:true,
   version:manifest.version,sha256:manifest.sha256,updateInfo:manifest};
  const service=startUpdatePredownload();
  const publish=(patch:Partial<typeof power>)=>{
   power={...power,...patch,publicationRevision:power.publicationRevision+1};
   receive({data:{event:'power.lifecycleChanged',data:power}});
  };
  try{
   await flush();
   check('one initial state read fails or remains in flight with the original power permit',()=>{
    assert.equal(stateReads,1);
    const original=calls.find(call=>call.cmd==='app.updateState')?.args;
    assert.deepEqual(original?.powerScope,[power.generation,power.suspendSerial,power.observedNotificationSequence]);
    assert.equal(original?.powerPublicationRevision,power.publicationRevision);
   });
   publish({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:2,observedNotificationSequence:2});
   await flush();await advance(1000);
   check('no state retry while suspended',()=>assert.equal(stateReads,1));
   holdState=false;
   publish({phase:'ready',hardwareWritesAllowed:true,generation:2,observedNotificationSequence:3});
   await flush();await advance(1000);
   check('current Ready adopts the Native installer without waiting on the old reply',()=>{
    assert.equal(stateReads,2);
    const current=calls.filter(call=>call.cmd==='app.updateState').at(-1)?.args;
    assert.deepEqual(current?.powerScope,[power.generation,power.suspendSerial,power.observedNotificationSequence]);
    assert.equal(current?.powerPublicationRevision,power.publicationRevision);
    assert.equal(updateSnapshot.installerActive,true);
    assert.equal(updateSnapshot.operationId,'native-install');
   });
   heldState.shift()?.({phase:'idle',downloadActive:false});
   publish({});
   observe(true,false);
   await flush();await advance(1000);
   check('late reply and duplicate Ready preserve the installer and do not compete with it',()=>{
    assert.equal(updateSnapshot.operationId,'native-install');
    assert.equal(updateSnapshot.installerActive,true);
    assert(!calls.some(c=>['app.checkUpdate','app.downloadUpdate','app.installUpdate'].includes(c.cmd)));
   });
  }finally{service.stop();await flush();}
  console.log('UPDATER_SERVICE_INITIALIZATION_RESUME_OK checks='+checks);
 }else if(powerInitialManifestResumeOnly){
  game.known=true;holdManifest=true;
  const priorFailure=process.argv.includes('--prior-failure');
  const missedReady=process.argv.includes('--missed-ready');
  const sameScope=process.argv.includes('--same-scope-publication');
  const {updateSnapshot}=await import('../src/bridge/updateManager');
  const service=startUpdatePredownload();
  const publish=(patch:Partial<typeof power>)=>{
   power={...power,...patch,publicationRevision:power.publicationRevision+1};
   receive({data:{event:'power.lifecycleChanged',data:power}});
  };
  try{
   await flush();await advance(1000);
   check('first background check has one held manifest request',()=>assert.equal(heldManifest.length,1));
   let oldSuspend=power;
   if(!sameScope){
    publish({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:2,observedNotificationSequence:2});
    oldSuspend=power;
    await flush();await advance(1000);
    check('suspended service does not start another manifest check',()=>assert.equal(heldManifest.length,1));
   }
   if(priorFailure)Object.assign(updateSnapshot,{phase:'failed',stage:'download',error:'previous check failed'});
   const ready={phase:'ready',hardwareWritesAllowed:true,generation:2,observedNotificationSequence:3};
   const callsBeforeReady=calls.length;
   if(missedReady)power={...power,...ready,publicationRevision:power.publicationRevision+1};
   else publish(sameScope?{}:ready);
   await flush();await advance(missedReady?5000:1000);
   check('current Ready checks a manifest before the old renderer reply arrives',()=>assert.equal(heldManifest.length,2));
   if(sameScope)check('the replacement check uses the new publication without repeating idle admission',()=>{
    const recovery=calls.slice(callsBeforeReady);
    const check=recovery.find(c=>c.cmd==='app.checkUpdate');
    assert.deepEqual(check?.args.powerScope,[power.generation,power.suspendSerial,power.observedNotificationSequence]);
    assert.equal(check?.args.powerPublicationRevision,power.publicationRevision);
    assert(!recovery.some(c=>c.cmd==='app.updatePredownloadActivity'));
   });
   if(missedReady)check('shared readback readmits idle work in the new power scope',()=>{
    const recovery=calls.slice(callsBeforeReady);
    const read=recovery.findIndex(c=>c.cmd==='power.lifecycle');
    const admission=recovery.findIndex(c=>c.cmd==='app.updatePredownloadActivity'&&c.args.idle===true);
    const check=recovery.findIndex(c=>c.cmd==='app.checkUpdate');
    assert(read>=0&&read<admission&&admission<check);
    assert.deepEqual(recovery[admission].args.power,[2,2,3]);
   });
   heldManifest.shift()!({version:v(3),sha256:sha});await flush();
   check('late prior manifest cannot start a download',()=>assert.equal(pending,null));
   if(process.argv.includes('--native-busy')){
    const retry=calls.filter(c=>c.cmd==='app.checkUpdate').at(-1)!;
    heldManifest.shift();
    receive({data:{id:retry.id,error:'Update manifest check already running'}});await flush();
    check('native mutex rejection does not publish a failed check or write failure backoff',()=>{
     if(priorFailure){assert.equal(updateSnapshot.phase,'failed');assert.equal(updateSnapshot.error,'previous check failed');}
     else assert.notEqual(updateSnapshot.phase,'failed');
     assert.equal(policy.failureCount,0);
     assert(!calls.some(c=>c.cmd==='app.updatePredownloadSchedule'));
    });
    await advance(30000);
    check('ordinary review cadence retries once after the native mutex rejection',()=>assert.equal(heldManifest.length,1));
   }
   heldManifest.shift()!({version:v(2),sha256:sha});await flush();
   check('only the current manifest begins one background transfer',()=>{
    assert.equal(pending?.args.version,v(2));assert.equal(calls.filter(c=>c.cmd==='app.downloadUpdate'&&!c.args.cacheOnly).length,1);
   });
   if(missedReady){
    const transfer=pending;
    const cancels=calls.filter(c=>c.cmd==='app.cancelUpdateDownload').length;
    receive({data:{event:'power.lifecycleChanged',data:oldSuspend}});
    receive({data:{event:'power.lifecycleChanged',data:power}});
    await flush();await advance(1000);
    check('late Suspend and duplicate Ready leave the readback-restored transfer running',()=>{
     assert(pending&&pending===transfer);
     assert.equal(calls.filter(c=>c.cmd==='app.cancelUpdateDownload').length,cancels);
     assert.equal(calls.filter(c=>c.cmd==='app.downloadUpdate'&&!c.args.cacheOnly).length,1);
    });
   }
  }finally{service.stop();await flush();}
 }else if(powerManifestResumeOnly){
  game.known=true;
  const service=startUpdatePredownload();
  try{
   await flush();await advance(1000);
   assert.equal(pending?.args.version,v(1));
   holdManifest=true;await advance(60000);
   assert.equal(heldManifest.length,1,'old successor check must be in flight');
   const heldSave=process.argv.includes('--hold-target-save');
   if(heldSave){
    holdTargetSave=true;
    heldManifest.shift()!({version:v(3),sha256:sha});await flush();
    assert.equal(heldTargetSaves.length,1);
   }
   const sameScope=process.argv.includes('--same-scope-publication');
   const sequence=sameScope?1:2;
   power={...power,publicationRevision:2,observedNotificationSequence:sequence};
   receive({data:{event:'power.lifecycleChanged',data:power}});await flush();await advance(1);
   if(heldSave){
    check('submitted target save keeps its owner until the receipt settles',()=>{
     assert.equal(heldManifest.length,0);
     assert.equal(heldTargetSaves.length,1);
    });
    holdTargetSave=false;heldTargetSaves.shift()!(true);await flush();await advance(1);
    check('new publication restarts the check after the old save settles',()=>assert.equal(heldManifest.length,1));
   }else{
    check('new public observation replaces the held read before its old reply',()=>assert.equal(heldManifest.length,2));
    heldManifest.shift()!({version:v(3),sha256:sha});await flush();
   }
   check('late manifest cannot save a target or cancel the transfer',()=>{
    assert.equal(calls.filter(c=>c.cmd==='app.updatePredownloadTarget'||c.cmd==='app.cancelUpdateDownload').length,heldSave?1:0);
   });
   holdManifest=false;heldManifest.shift()!({version:v(2),sha256:sha});await flush();
   check('current manifest saves only the successor in scope',()=>{
    const saves=calls.filter(c=>c.cmd==='app.updatePredownloadTarget').map(c=>[c.args.version,c.args.powerScope[2],c.args.powerPublicationRevision]);
    assert.deepEqual(saves,heldSave?[[v(3),1,1],[v(2),sequence,power.publicationRevision]]:[[v(2),sequence,power.publicationRevision]]);
   });
  }finally{service.stop();await flush();}
 }else if(powerActivityReadmissionOnly&&process.argv.includes('--scheduler-policy-publication-turnover')){
  policy.enabled=false;
  holdNextActivityPolicy=true;
  const service=startUpdatePredownload();
  try{
   await flush();await advance(1000);
   assert.equal(heldActivityPolicy.length,1);
   const reads=()=>calls.filter(c=>c.cmd==='app.updatePredownloadRead').map(c=>c.args.powerPublicationRevision);
   assert.deepEqual(reads(),[1]);
   const consecutivePublications=process.argv.includes('--consecutive-publications');
   if(consecutivePublications)holdNextActivityPolicy=true;
   power={...power,publicationRevision:2};
   receive({data:{event:'power.lifecycleChanged',data:power}});await flush();await advance(1000);
   check('scheduler reissues policy under the new Ready while game evidence is unknown',()=>assert.deepEqual(reads(),[1,2]));
   assert.equal(stateReads,consecutivePublications?0:1);
   const expectedRevisions=[1,2];
   if(consecutivePublications){
    assert.equal(heldActivityPolicy.length,2);
    power={...power,publicationRevision:3};
    receive({data:{event:'power.lifecycleChanged',data:power}});await flush();await advance(1000);
    expectedRevisions.push(3);
    check('a third Ready issues one successor while both earlier policy replies are held',()=>{
     assert.deepEqual(reads(),expectedRevisions);
     assert.equal(stateReads,1);
    });
    heldActivityPolicy.pop()!(true);await flush();
   }
   heldActivityPolicy.shift()!(process.argv.includes('--late-error'));await flush();await advance(30000);
   check('late policy reply does not reinitialize or grant download admission',()=>{
    assert.deepEqual(reads(),expectedRevisions);
    assert.equal(stateReads,1);
    assert.ok(!calls.some(c=>c.cmd==='app.checkUpdate'||c.cmd==='app.updatePredownloadActivity'&&c.args.idle));
   });
  }finally{service.stop();await flush();}
 }else if(powerActivityReadmissionOnly&&process.argv.includes('--policy-publication-turnover')){
  game.known=true;manifest={version:APP_VERSION,sha256:sha};
  power={...power,phase:'suspended',hardwareWritesAllowed:false};
  const service=startUpdatePredownload();
  try{
   await flush();calls.length=0;holdNextActivityPolicy=true;
   power={...power,phase:'ready',hardwareWritesAllowed:true,publicationRevision:2,observedNotificationSequence:2};
   receive({data:{event:'power.lifecycleChanged',data:power}});await flush();
   assert.equal(heldActivityPolicy.length,1);
   power={...power,publicationRevision:3};
   receive({data:{event:'power.lifecycleChanged',data:power}});await flush();
   const reads=()=>calls.filter(c=>c.cmd==='app.updatePredownloadRead');
   check('a newer publication replaces a held idle policy read before it returns',()=>{
    assert.ok(reads().some(c=>c.args.powerPublicationRevision===3));
    assert.equal(calls.filter(c=>c.cmd==='app.updatePredownloadActivity'&&c.args.idle).length,1);
   });
   const readCount=reads().length;
   heldActivityPolicy.shift()!(false);await flush();
   check('the retired policy reply does not start another read',()=>assert.equal(reads().length,readCount));
  }finally{service.stop();await flush();}
 }else if(powerActivityReadmissionOnly&&process.argv.includes('--policy-read-failure')){
  game.known=true;manifest={version:APP_VERSION,sha256:sha};
  power={...power,phase:'suspended',hardwareWritesAllowed:false};
  const service=startUpdatePredownload();
  try{
   const initialHeld=process.argv.includes('--initial-held-recheck');
   const admissionHeld=process.argv.includes('--admission-held-recheck');
   await flush();calls.length=0;failNextActivityPolicy=initialHeld||admissionHeld?0:2;
   holdNextActivityPolicy=initialHeld;
   holdNextIdleAdmission=admissionHeld;
   power={...power,phase:'ready',hardwareWritesAllowed:true,publicationRevision:2,observedNotificationSequence:2};
   receive({data:{event:'power.lifecycleChanged',data:power}});await flush();
   const admissions=()=>calls.filter(c=>c.cmd==='app.updatePredownloadActivity'&&c.args.idle).length;
   const reads=()=>calls.filter(c=>c.cmd==='app.updatePredownloadRead').length;
   assert.equal(failNextActivityPolicy,0);assert.equal(admissions(),1);
   const prior=reads();
   if(admissionHeld&&process.argv.includes('--reentrant-idle-ack')){
    const {restoreBackgroundTarget,setBackgroundGamePaused,updateSnapshot}=await import('../src/bridge/updateManager');
    const {watch}=await import('vue');
    assert.equal(prior,0);assert.equal(heldIdleAdmissions.length,1);
    setBackgroundGamePaused(true);
    await restoreBackgroundTarget({version:v(1),sha256:sha});
    let replaced=false;
    const off=watch(()=>updateSnapshot.phase,phase=>{
     if(phase!=='available'||replaced)return;
     replaced=true;
     holdNextIdleAdmission=true;
     power={...power,publicationRevision:3,suspendSerial:2,observedNotificationSequence:3};
     receive({data:{event:'power.lifecycleChanged',data:power}});
    },{flush:'sync'});
    try{
     heldIdleAdmissions.shift()!();await flush();
     assert(replaced);assert.equal(admissions(),2);assert.equal(reads(),0);
     assert.equal(heldIdleAdmissions.length,1);
     const before=calls.filter(c=>c.cmd==='power.lifecycle').length;
     receive({data:{event:'window.shown',data:{}}});await flush();
     assert.equal(calls.filter(c=>c.cmd==='power.lifecycle').length,before+1);
     failNextActivityPolicy=2;
     heldIdleAdmissions.shift()!();await flush();
     check('an old acknowledgement cannot take the successor policy retry slot',()=>{
      assert.equal(reads(),3);assert.equal(admissions(),2);
     });
    }finally{off();}
   }else if(admissionHeld){
    assert.equal(prior,0);assert.equal(heldIdleAdmissions.length,1);
    const powerReads=()=>calls.filter(c=>c.cmd==='power.lifecycle').length;
    const before=powerReads();
    for(const event of ['window.shown','window.focus']){receive({data:{event,data:{}}});await flush();}
    assert.equal(powerReads(),before+2);assert.equal(reads(),0);
    const retire=process.argv.includes('--suspend-during-retry');
    if(retire){
     power={...power,phase:'suspended',hardwareWritesAllowed:false,generation:2,suspendSerial:2,publicationRevision:3,observedNotificationSequence:3};
     receive({data:{event:'power.lifecycleChanged',data:power}});await flush();
    }
    failNextActivityPolicy=2;
    heldIdleAdmissions.shift()!();await flush();
    check(retire?'new suspend retires confirmation held before idle admission':'confirmation held before idle admission yields one policy retry',()=>{
     assert.equal(reads(),retire?0:3);assert.equal(admissions(),1);
     assert.ok(!calls.some(c=>['app.downloadUpdate','app.updatePredownloadSchedule','app.updatePredownloadTarget','app.checkUpdate'].includes(c.cmd)));
    });
   }else if(initialHeld){
    assert.equal(prior,1);assert.equal(heldActivityPolicy.length,1);
    const powerReads=()=>calls.filter(c=>c.cmd==='power.lifecycle').length;
    const before=powerReads();
    receive({data:{event:'window.shown',data:{}}});await flush();
    receive({data:{event:'window.focus',data:{}}});await flush();
    assert.equal(powerReads(),before+2);assert.equal(reads(),prior);
    const retire=process.argv.includes('--suspend-during-retry');
    if(retire){
     power={...power,phase:'suspended',hardwareWritesAllowed:false,generation:2,suspendSerial:2,publicationRevision:3,observedNotificationSequence:3};
     receive({data:{event:'power.lifecycleChanged',data:power}});await flush();
    }
    failNextActivityPolicy=1;
    heldActivityPolicy.shift()!(true);await flush();
    check(retire?'new suspend retires initial Ready confirmation':'early Ready confirmations yield one read after both initial attempts fail',()=>{
     assert.equal(reads(),prior+(retire?0:2));assert.equal(admissions(),1);
     assert.ok(!calls.some(c=>['app.downloadUpdate','app.updatePredownloadSchedule','app.updatePredownloadTarget','app.checkUpdate'].includes(c.cmd)));
    });
   }else if(process.argv.includes('--held-recheck')){
    const retire=process.argv.includes('--suspend-during-retry');
    const recheck=async(event:string)=>{receive({data:{event,data:{}}});await flush();};
    const powerReads=()=>calls.filter(c=>c.cmd==='power.lifecycle').length;
    const existingTimers=new Set(timers.keys());
    holdNextActivityPolicy=true;
    await recheck('window.shown');
    check('one shared confirmation starts the held policy retry',()=>{
     assert.equal(heldActivityPolicy.length,1);assert.equal(reads(),prior+1);assert.equal(admissions(),1);
    });
    const beforeRechecks=powerReads();
    await recheck('window.restored');await recheck('window.focus');
    check('independent shared confirmations arrive without starting parallel policy reads',()=>{
     assert.equal(powerReads(),beforeRechecks+2);assert.equal(reads(),prior+1);
    });
    if(retire){
     const policyTimers=[...timers].filter(([id,timer])=>!existingTimers.has(id)&&timer.at===now+5000);
     assert.equal(policyTimers.length,1,'the held policy IPC owns one timeout');
     power={...power,phase:'suspended',hardwareWritesAllowed:false,generation:2,suspendSerial:2,publicationRevision:3,observedNotificationSequence:3};
     receive({data:{event:'power.lifecycleChanged',data:power}});await flush();
     check('suspend releases the held policy IPC before its reply',()=>assert(!timers.has(policyTimers[0][0])));
    }
    const beforeReply=reads();
    const oldReply=heldActivityPolicy.shift()!;
    if(retire&&process.argv.includes('--wake-before-policy-reply')){
     const transfers=()=>calls.filter(c=>c.cmd==='app.downloadUpdate'&&!c.args.cacheOnly).length;
     manifest={version:v(1),sha256:sha};
     power={...power,phase:'ready',hardwareWritesAllowed:true,publicationRevision:4,observedNotificationSequence:4};
     receive({data:{event:'power.lifecycleChanged',data:power}});await flush();await advance(1000);
     check('new Ready starts one transfer before the retired policy reply',()=>{
      assert.equal(admissions(),2);assert(reads()>beforeReply);assert.equal(transfers(),1);assert.equal(pending?.args.version,v(1));
     });
     const transfer=pending,afterWake=calls.length;
     oldReply();await flush();
     check('late old policy success leaves the current transfer and admission undisturbed',()=>{
      assert.equal(pending,transfer);assert.equal(calls.length,afterWake);assert.equal(transfers(),1);assert(gate);
     });
    }else{
     oldReply(true);await flush();
     check(retire?'new suspend cancels the retained confirmation':'held failure uses the retained confirmation once before the minute probe',()=>{
      assert.equal(reads(),beforeReply+(retire?0:1));assert.equal(admissions(),1);
      assert.ok(!calls.some(c=>['app.downloadUpdate','app.updatePredownloadSchedule','app.updatePredownloadTarget','app.checkUpdate'].includes(c.cmd)));
      if(retire)assert.equal(gate,false);
     });
    }
   }else if(process.argv.includes('--minute-probe')){
    const retire=process.argv.includes('--suspend-during-retry');
    manifest={version:v(1),sha256:sha};
    const transfers=()=>calls.filter(c=>c.cmd==='app.downloadUpdate'&&!c.args.cacheOnly).length;
    const publishes=()=>calls.filter(c=>['app.updatePredownloadSchedule','app.updatePredownloadTarget','app.checkUpdate'].includes(c.cmd)).length;
    holdNextActivityPolicy=retire;
    await advance(60000);
    check('the minute probe retries policy without a new notification or idle admission',()=>{
     assert(reads()>prior);assert.equal(admissions(),1);assert.equal(heldActivityPolicy.length,retire?1:0);
    });
    if(retire){
     assert.equal(transfers(),0);
     power={...power,phase:'suspended',hardwareWritesAllowed:false,generation:2,suspendSerial:2,publicationRevision:3,observedNotificationSequence:3};
     receive({data:{event:'power.lifecycleChanged',data:power}});await flush();
     const before=publishes();
     heldActivityPolicy.shift()!();await flush();await advance(1000);
     check('the retired policy reply cannot start or reschedule a transfer',()=>{
      assert.equal(transfers(),0);assert.equal(publishes(),before);assert.equal(admissions(),1);assert.equal(gate,false);
     });
     power={...power,phase:'ready',hardwareWritesAllowed:true,publicationRevision:4,observedNotificationSequence:4};
     receive({data:{event:'power.lifecycleChanged',data:power}});await flush();
    }
    await advance(1000);
    check('current policy starts exactly one transfer under the current idle admission',()=>{
     assert.equal(pending?.args.version,v(1));assert.equal(transfers(),1);assert.equal(admissions(),retire?2:1);
    });
   }else{
    receive({data:{event:'window.shown',data:{}}});await flush();
    check('same-scope shared recheck retries the policy without replaying idle admission',()=>{assert(reads()>prior);assert.equal(admissions(),1);});
    await advance(61000);
    check('settled policy does not replay the activity on the original probe cadence',()=>assert.equal(admissions(),1));
   }
  }finally{service.stop();await flush();}
 }else if(powerActivityReadmissionOnly){
  game.known=true;
  manifest={version:APP_VERSION,sha256:sha};
  rejectActivity=true;
  const service=startUpdatePredownload();await flush();
  const activities=()=>calls.filter(c=>c.cmd==='app.updatePredownloadActivity'&&c.args.idle).length;
  const emit=()=>receive({data:{event:'power.lifecycleChanged',data:power}});
  try{
   const denied=activities();
   check('the initial activity rejection keeps network work closed',()=>{assert(denied>0);assert.equal(gate,false);assert(!calls.some(c=>c.cmd==='app.checkUpdate'));});
   rejectActivity=false;emit();await flush();
   check('duplicate Ready cannot retry activity',()=>assert.equal(activities(),denied));
   power={...power,publicationRevision:2,observedNotificationSequence:2};emit();await flush();
   check('new admitted sequence restores rejected activity without waiting for the minute probe',()=>{assert.equal(activities(),denied+1);assert.equal(gate,true);});
   power={...power,publicationRevision:3,observedNotificationSequence:3};emit();await flush();
   check('healthy admission does not replay on another notice',()=>assert.equal(activities(),denied+1));
   holdActivityPolicy=true;observe(true,false);await flush();
   const before=activities(),start=calls.length,abort=AbortController.prototype.abort;
   let nested=false;
   AbortController.prototype.abort=function(reason?:unknown){
    abort.call(this,reason);
    if(nested)return;
    nested=true;game.game=null;holdActivityPolicy=false;
    power={...power,publicationRevision:4,observedNotificationSequence:4,suspendSerial:2};emit();
   };
   try{observe(true,true);}finally{AbortController.prototype.abort=abort;}
   await flush();
   check('Ready during old activity policy cancellation publishes only the current idle fact',()=>{
    assert(nested);assert.deepEqual(calls.slice(start).filter(c=>c.cmd==='app.updatePredownloadActivity').map(c=>c.args.idle),[true]);
    assert.equal(gate,true);assert.equal(activities(),before+1);
   });
   power={...power,phase:'suspended',hardwareWritesAllowed:false,publicationRevision:5,observedNotificationSequence:5,suspendSerial:3};emit();await flush();
   check('new suspend closes the activity again',()=>{assert.equal(gate,false);assert.equal(activities(),before+1);});
   rejectNextIdle=1;
   const {getSharedPowerLifecycleDiagnostics}=await import('../src/bridge/powerLifecycleState');
   const confirmations=()=>getSharedPowerLifecycleDiagnostics().counters.confirmationDelivered??0;
   const afterSuspend=activities(),beforeConfirmation=confirmations();
   power={...power,phase:'ready',hardwareWritesAllowed:true,publicationRevision:6,observedNotificationSequence:6};emit();await flush();
   check('a wake activity rejection gets one replacement after confirming the same Ready',()=>{
    assert.equal(confirmations(),beforeConfirmation+1);
    assert.equal(activities(),afterSuspend+2);assert.equal(gate,true);
   });
   rejectNextIdle=2;
   power={...power,phase:'suspended',hardwareWritesAllowed:false,publicationRevision:7,observedNotificationSequence:7,suspendSerial:4};emit();await flush();
   const deniedStart=activities();
   power={...power,phase:'ready',hardwareWritesAllowed:true,publicationRevision:8,observedNotificationSequence:8};emit();await flush();
   emit();await flush();
   check('a second rejection and duplicate Ready leave the idle gate closed without looping',()=>{
    assert.equal(activities(),deniedStart+2);assert.equal(gate,false);
   });
   power={...power,phase:'suspended',hardwareWritesAllowed:false,publicationRevision:9,observedNotificationSequence:9,suspendSerial:5};emit();await flush();
   const beforeHeld=activities();rejectNextIdle=1;holdPowerRead=true;
   power={...power,phase:'ready',hardwareWritesAllowed:true,publicationRevision:10,observedNotificationSequence:10};emit();await flush();
   assert.equal(activities(),beforeHeld+1);
   assert(heldPowerReads.length>0);
   assert.equal(getSharedPowerLifecycleDiagnostics().read.pendingReadyConfirmations,1);
   holdPowerRead=false;
   power={...power,phase:'suspended',hardwareWritesAllowed:false,publicationRevision:11,observedNotificationSequence:11,suspendSerial:6};emit();await flush();
   for(const reply of heldPowerReads.splice(0))reply();
   await flush();
   check('new suspend cancels the held confirmation and its late Ready cannot register idle',()=>{
    assert.equal(getSharedPowerLifecycleDiagnostics().read.pendingReadyConfirmations,0);
    assert.equal(activities(),beforeHeld+1);assert.equal(gate,false);
   });
  }finally{service.stop();await flush();}
 }else if(powerAdoptedResumeOnly){
  const suspend=process.argv.includes('--suspend');
  game.known=true;policy.enabled=false;policy.lastNotifiedBoot=policy.bootId;
  const operationId='adopted-sleep-transfer';
  const running={...native,...manifest,phase:'downloading',stage:'download',downloadActive:true,
   background:true,operationId,activeDownloadOperation:operationId};
  native=running;
  const service=startUpdatePredownload();await flush();
  try{
   await advance(1000);
   check('the scheduler has one adopted transfer read in flight',()=>{assert.equal(heldState.length,1);assert.equal(heldCache.length,0);});
   native={...running,phase:'interrupted',downloadActive:false,activeDownloadOperation:''};
   receive({data:{event:'update.progress',data:native}});
   power={...power,publicationRevision:2,observedNotificationSequence:2,
    ...(suspend?{phase:'suspended',hardwareWritesAllowed:false,suspendSerial:2}:{})};
   receive({data:{event:'power.lifecycleChanged',data:power}});await flush();
   heldState.shift()!(running);await flush();
   const {updateSnapshot}=await import('../src/bridge/updateManager');
   check('late adopted status does not restore the obsolete live transfer',()=>assert.equal(updateSnapshot.phase,'interrupted'));
   if(suspend){
    await advance(1000);
    check('a still-suspended scope does not start cache verification',()=>assert.equal(heldCache.length,0));
    power={...power,phase:'ready',generation:2,hardwareWritesAllowed:true,publicationRevision:3,observedNotificationSequence:3};
    receive({data:{event:'power.lifecycleChanged',data:power}});await flush();
   }
   await advance(1000);
   check('current Ready resumes the still-pending local cache check',()=>assert.equal(heldCache.length,1));
   heldCache.shift()!.result(true);await flush();await advance(60000);
   check('one local cache check completes with no network or extra retry',()=>{
    const downloads=calls.filter(c=>c.cmd==='app.downloadUpdate');
    assert.equal(updateSnapshot.phase,'downloaded');assert.equal(downloads.length,1);assert.equal(downloads[0].args.cacheOnly,true);
    assert.ok(!calls.some(c=>c.cmd==='app.checkUpdate'||c.cmd==='app.updatePredownloadSchedule'));
    assert.deepEqual([...timers.values()].map(timer=>timer.at-now),[6*60*60*1000-60000]);
   });
  }finally{service.stop();await flush();}
  check('stopping the owner releases its listeners and cache deadline',()=>{assert.equal(listeners.size,0);assert.equal(timers.size,0);});
 }else if(powerCacheResumeOnly){
  const suspend=process.argv.includes('--suspend'),miss=process.argv.includes('--cache-miss');
  game.known=true;policy.enabled=false;policy.lastNotifiedBoot=policy.bootId;
  native={...native,...manifest,phase:'interrupted',stage:'download'};
  const service=startUpdatePredownload();await flush();
  try{
   await advance(1000);
   check('interrupted package starts one cache-only probe with predownload disabled',()=>assert.equal(heldCache.length,1));
   power={...power,observedNotificationSequence:2,...(suspend?{phase:'suspended',hardwareWritesAllowed:false,suspendSerial:2}:{})};
   receive({data:{event:'power.lifecycleChanged',data:power}});await flush();
   check('public scope change preserves the old probe owner until the Native terminal',()=>assert.equal(heldCache.length,1));
   heldCache.shift()!.error('Background download paused for power transition');await flush();
   if(suspend){
    await advance(1000);
    check('the suspended scope never restarts the cache-only probe',()=>assert.equal(heldCache.length,0));
    power={...power,phase:'ready',generation:2,hardwareWritesAllowed:true,observedNotificationSequence:3};
    receive({data:{event:'power.lifecycleChanged',data:power}});await flush();
   }
   await advance(1000);
   check('the current public scope resumes the retired cache-only probe',()=>assert.equal(heldCache.length,1));
   const reply=heldCache.shift()!;
   if(miss)reply.error('Verified cached update package is unavailable');else reply.result(true);
   await flush();
   const {updateSnapshot}=await import('../src/bridge/updateManager');
   if(miss){
    await advance(60000);
    check('a current cache miss finishes the retry without leaving a timer',()=>{assert.equal(updateSnapshot.phase,'failed');assert.equal(timers.size,0);});
   }else check('the verified cache is available',()=>assert.equal(updateSnapshot.phase,'downloaded'));
   check('no manifest, full package transfer or schedule write was required',()=>{
    assert.equal(calls.filter(c=>c.cmd==='app.downloadUpdate').length,2);
    assert.ok(calls.filter(c=>c.cmd==='app.downloadUpdate').every(c=>c.args.cacheOnly===true));
    assert.ok(!calls.some(c=>c.cmd==='app.checkUpdate'||c.cmd==='app.updatePredownloadSchedule'));
   });
  }finally{service.stop();await flush();}
 }else if(powerSequenceOnly){
  const duringAbort=process.argv.includes('--ready-during-abort');
  observe(true,true);policy.enabled=false;
  const reentrant=process.argv.includes('--reentrant-readmission');
  const {onSharedPowerLifecycle}=await import('../src/bridge/powerLifecycleState');
  const offReentrant=reentrant?onSharedPowerLifecycle(snapshot=>{
   if(snapshot.phase!=='suspended')return;
   power={...power,phase:'ready',hardwareWritesAllowed:true,publicationRevision:power.publicationRevision+1};
   receive({data:{event:'power.lifecycleChanged',data:power}});
  }):()=>{};
  const service=startUpdatePredownload();
  await flush();
  try{
   const {updateSnapshot}=await import('../src/bridge/updateManager');
   const installer={operationId:'installer-observed',phase:'installing',stage:'install',installerActive:true};
   const complete={...installer,phase:'completed',installerActive:false,repairAuthorized:false};
   const publish=(observedNotificationSequence:number)=>{
    power={...power,publicationRevision:power.publicationRevision+1,observedNotificationSequence};
    receive({data:{event:'power.lifecycleChanged',data:power}});
   };
   Object.assign(updateSnapshot,installer);await flush();holdState=true;
   await advance(60000);
   check('original installer probe holds one native state read',()=>assert.equal(heldState.length,1));
   if(duringAbort){
    game.game=null;
    const idleCalls=()=>calls.filter(c=>c.cmd==='app.updatePredownloadActivity'&&c.args.idle).length;
    const before=idleCalls(),abort=AbortController.prototype.abort;
    let injected=false;
    AbortController.prototype.abort=function(reason?:unknown){
     abort.call(this,reason);
     if(injected)return;
     injected=true;
     power={...power,phase:'ready',hardwareWritesAllowed:true,publicationRevision:power.publicationRevision+1};
     receive({data:{event:'power.lifecycleChanged',data:power}});
    };
    try{
     power={...power,phase:'suspended',hardwareWritesAllowed:false,publicationRevision:power.publicationRevision+1};
     receive({data:{event:'power.lifecycleChanged',data:power}});
    }finally{AbortController.prototype.abort=abort;}
    await flush();
    check('Ready during read cancellation registers current idle admission once',()=>{
     assert(injected);assert.equal(idleCalls(),before+1,JSON.stringify(calls.filter(c=>c.cmd==='app.updatePredownloadActivity')));
     assert.equal(gate,true);
    });
    await advance(0);
    check('Ready during cancellation replaces the original installer read',()=>assert.equal(heldState.length,2));
   }else if(reentrant){
    power={...power,phase:'suspended',hardwareWritesAllowed:false,publicationRevision:power.publicationRevision+1};
    receive({data:{event:'power.lifecycleChanged',data:power}});await flush();
    await advance(0);
    check('same-scope readmission replaces a blocked read before its reply',()=>assert.equal(heldState.length,2));
   }else{
    const samePublicationScope=process.argv.includes('--same-scope-publication');
    publish(samePublicationScope?power.observedNotificationSequence:2);await flush();
    if(samePublicationScope){
     await advance(0);
     check('the new publication replaces the held installer read before its reply',()=>{
      assert.equal(heldState.length,2);
      const statusReads=calls.filter(c=>c.cmd==='app.updateState');
      assert.equal(statusReads.at(-1)?.args.powerPublicationRevision,power.publicationRevision);
      assert.equal(statusReads.at(-2)?.args.powerPublicationRevision,power.publicationRevision-1);
      assert(!calls.some(c=>['app.downloadUpdate','app.installUpdate','app.cancelUpdateDownload'].includes(c.cmd)));
     });
    }
   }
   heldState.shift()!(complete);await flush();
   check('a newer Ready rejects the old installer completion',()=>assert.equal(updateSnapshot.installerActive,true));
   await advance(0);
   check('the retired observation makes exactly one immediate successor probe',()=>assert.equal(heldState.length,1));
   heldState.shift()!(complete);await flush();
   check('the current probe accepts the original operation completion',()=>assert.equal(updateSnapshot.phase,'completed'));
   const reads=calls.filter(c=>c.cmd==='app.updateState').length;
   publish(3);await flush();await advance(1000);
   check('an idle notification sequence change schedules no read or timer',()=>{assert.equal(calls.filter(c=>c.cmd==='app.updateState').length,reads);assert.equal(timers.size,0);});
  }finally{service.stop();offReentrant();await flush();}
 }else if(!idleTimersOnly){
 const service=startUpdatePredownload();await flush();await advance(15000);
 check('real lifecycle starts paused until game detection is initialized',()=>{assert.equal(calls.filter(x=>x.cmd==='app.checkUpdate').length,0);assert.equal(updatePredownloadState.phase,'paused');});
 observe(true,true);await flush();await advance(1000);
 check('detected game blocks startup and keeps provider state paused',()=>{assert.equal(calls.filter(x=>x.cmd==='app.downloadUpdate').length,0);assert.equal(gate,false);});
 observe(true,false);await flush();await advance(1000);
 check('confirmed idle admission permits one background transfer',()=>{assert.equal(calls.filter(x=>x.cmd==='app.checkUpdate').length,1);assert.equal(pending.args.version,v(1));});
 observe(true,true);await flush();await advance(1000);
 check('game entry cancels the current transfer and shows pause rather than failure',()=>{assert.equal(pending,null);assert.equal(updatePredownloadState.phase,'paused');assert.equal(policy.failureCount,0);});
 const before=calls.filter(x=>x.cmd==='app.checkUpdate'||x.cmd==='app.downloadUpdate').length;await advance(60000);
 check('periodic successor probe performs no network work during gameplay',()=>assert.equal(calls.filter(x=>x.cmd==='app.checkUpdate'||x.cmd==='app.downloadUpdate').length,before));
 manifest={version:v(3),sha256:sha};observe(false,false);await flush();await advance(1000);
 check('unknown detection after game exit cannot be treated as idle',()=>assert.equal(pending,null));
 observe(true,false);await flush();await advance(1000);
 check('game exit refreshes the manifest and skips to the actual newest version',()=>assert.equal(pending.args.version,v(3)));
 service.stop();await flush();
 check('lifecycle stop releases watcher subscription timers and native admission',()=>{assert.equal(listeners.size,0);assert.equal(timers.size,0);assert.equal(gate,false);});
 }
 else {
  const measurements:any[]=[];
  const delay=()=>Math.min(...[...timers.values()].map(t=>t.at-now));
  const unknown=startUpdatePredownload();await flush();await advance(15000);
  check('unknown game admission has no repeated service or scheduler timer',()=>{assert.equal(timers.size,0);assert.equal(gate,false);});
  unknown.stop();await flush();
  game.known=true;game.game=null;policy.enabled=false;manifest={version:APP_VERSION,sha256:sha};
  const activities=calls.filter(c=>c.cmd==='app.updatePredownloadActivity').length;
  const service=startUpdatePredownload();await flush();await advance(15000);
  check('initialized source sends one startup native activity transaction',()=>assert.equal(calls.filter(c=>c.cmd==='app.updatePredownloadActivity').length-activities,1));
  const initialCalls=calls.length,wakes=await advance(120000);
  check('disabled steady service has zero timers callbacks or native reads',()=>{assert.equal(timers.size,0);assert.equal(wakes,0);assert.equal(calls.length,initialCalls);});
  measurements.push({case:'disabled',simulatedMs:120000,wakes,nativeCalls:calls.length-initialCalls,timers:timers.size});
  const {setUpdatePredownloadEnabled}=await import('../src/bridge/updatePredownload');
  await setUpdatePredownloadEnabled(true);await flush();await advance(1000);
  const checked=calls.filter(c=>c.cmd==='app.checkUpdate').length;assert.equal(checked,1);
  const enabledCalls=calls.length,enabledWakes=await advance(120000);
  check('enabled latest state keeps one actual deadline and no minute probe',()=>{assert.equal(timers.size,1);assert(delay()>5*60*60*1000);assert.equal(enabledWakes,0);assert.equal(calls.length,enabledCalls);});
  measurements.push({case:'enabled-latest',simulatedMs:120000,wakes:enabledWakes,nativeCalls:calls.length-enabledCalls,timers:timers.size,nextDelayMs:delay()});
  observe(true,true);await flush();await advance(1000);
  check('game admission clears idle clocks while preserving paused state',()=>{assert.equal(timers.size,0);assert.equal(gate,false);});
  observe(true,false);await flush();await advance(1000);assert(gate);assert.equal(calls.filter(c=>c.cmd==='app.checkUpdate').length,checked+1);
  (navigator as any).onLine=false;win.dispatchEvent(new Event('offline'));await flush();await advance(1000);
  check('offline idle has no clock and online event reactivates existing service',()=>assert.equal(timers.size,0));
  (navigator as any).onLine=true;win.dispatchEvent(new Event('online'));await flush();await advance(1000);assert.equal(timers.size,1);
  await setUpdatePredownloadEnabled(false);await flush();await advance(1000);assert.equal(timers.size,0);
  rejectActivity=true;observe(true,false);await flush();await advance(1000);
  check('rejected native admission retains only its sixty-second recovery probe',()=>{assert.equal(timers.size,1);assert.equal(delay(),59000);assert.equal(gate,false);});
  await advance(59000);assert.equal(gate,false);rejectActivity=false;await advance(60000);await advance(1000);assert.equal(gate,true);assert.equal(timers.size,0);
  const {updateSnapshot}=await import('../src/bridge/updateManager');
  updateSnapshot.installerActive=true;updateSnapshot.phase='installing';await flush();
  const late=[...timers.values()];assert(late.some(t=>t.at-now===60000));
  service.stop();await flush();const stoppedCalls=calls.length;
  for(const t of late)void t.fn();await flush();
  check('active installer observation survives OFF and stop cancels late callbacks',()=>{assert.equal(timers.size,0);assert.equal(listeners.size,0);assert.equal(gate,false);assert.equal(calls.length,stoppedCalls);});
  console.log('UPDATER_SERVICE_IDLE_MEASUREMENTS '+JSON.stringify(measurements));
 }
 console.log('UPDATER_SERVICE_GAME_SELFTEST_OK checks='+checks+' (real service/manager/provider, mocked shared game evidence and native IPC)');
}finally{globalThis.setTimeout=realSet;globalThis.clearTimeout=realClear;Date.now=realNow;}
