import assert from 'node:assert/strict';
import crypto from 'node:crypto';
// Preparation only: compile actual App bodies in the original audited bundle.
// All modules outside the App scheduler remain explicit inert dependency ports.
export function appPowerResumeSource(app, sleepPlans = null) {
 const functions=['powerEventGeneration','notePowerTransitionGeneration','onPowerSuspending','onPowerResuming','onPowerResumeReady','onSharedFanWake','onFanResumeReady','onPowerResumed','scheduleResumeTransaction'];
 if(app.includes('function scheduleBackgroundVideoResume('))functions.push('scheduleBackgroundVideoResume');
 if(app.includes('function onResumeGameTargetReadiness('))functions.push('onResumeGameTargetReadiness');
 const masked=app.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g,value=>' '.repeat(value.length));
 const chunks=functions.map(name=>{const anchor='function '+name+'(';const start=app.indexOf(anchor);assert(start>=0&&app.indexOf(anchor,start+1)<0,'APP_RESUME_FUNCTION_UNIQUE '+name);const open=masked.indexOf('{',start);let depth=0,end=-1;for(let i=open;i<masked.length;i++){if(masked[i]==='{')depth++;else if(masked[i]==='}'&&--depth===0){end=i+1;break;}}assert(open>start&&end>open,'APP_RESUME_COMPLETE_FUNCTION '+name);const text=app.slice(start,end);return{name,text,sha256:crypto.createHash('sha256').update(text).digest('hex')};});
 const begin='  stopSharedPowerWatch = onSharedPowerLifecycle(state => {';
 const at=app.indexOf(begin);assert(at>=0&&app.indexOf(begin,at+1)<0,'APP_RESUME_SHARED_CALLBACK_UNIQUE');
 // Keep adjacent mount subscriptions outside the extracted callback.
 const callbackStart=at+begin.length,closing=/\r?\n  \}(?:, (\{ [^{}\r\n]+ \}))?\);(?=\r?\n)/.exec(app.slice(callbackStart));
 assert(closing,'APP_RESUME_SHARED_CALLBACK_END');
 const until=callbackStart+closing.index+closing[0].length;
 const body=app.slice(callbackStart,callbackStart+closing.index);
 const followupBegin=app.indexOf("// This consumer retains only the exact stages"),followupEnd=app.indexOf("let resumeLifecycleActive",followupBegin);assert(followupBegin>=0&&followupEnd>followupBegin,"APP_RESUME_FOLLOWUP_DECLARATION_UNIQUE");const followupDeclaration=app.slice(followupBegin,followupEnd);
 const observationDeclaration=app.match(/^  let sharedPowerKey = [^\r\n]+;\r?\n  let networkWakeAdmissionRevision = 0;/m)?.[0];assert(observationDeclaration&&app.split(observationDeclaration).length===2,'APP_RESUME_OBSERVATION_DECLARATION_UNIQUE');
 const scopeDeclaration=app.match(/^  let sharedSuspendScope: [^\r\n]+;/m)?.[0];assert(scopeDeclaration&&app.split(scopeDeclaration).length===2,'APP_RESUME_SUSPEND_SCOPE_DECLARATION_UNIQUE');
 const backgroundDeclaration=app.match(/^  let backgroundRefreshOnReady = [^\r\n]+;/m)?.[0];assert(backgroundDeclaration&&app.split(backgroundDeclaration).length===2,'APP_RESUME_BACKGROUND_DECLARATION_UNIQUE');
 const backgroundStart=app.indexOf('let sharedMediaDirty=');
 const backgroundEnd=app.indexOf('async function readDynamicGameBackground(',backgroundStart);
 assert(backgroundStart>=0&&backgroundEnd>backgroundStart,'APP_BACKGROUND_QUEUE_SOURCE');
 const backgroundQueue=app.slice(backgroundStart,backgroundEnd);
 const sleepBegin=app.search(/(?:let|const) sleepPlanOptimizationQueue/),sleepEnd=app.indexOf('let latestResumeGeneration',sleepBegin);
 const sleepDeclaration=app.slice(sleepBegin,sleepEnd);
 const readyBegin=app.indexOf('async function powerLifecycleReadyForWrites('),readyEnd=app.indexOf('\n}',readyBegin)+2;
 const readyBody=app.slice(readyBegin,readyEnd);
 const optimizerBegin=sleepPlans?.indexOf('export async function optimizeSleepPowerPlans(')??-1;
 const optimizerEnd=optimizerBegin>=0?sleepPlans.indexOf('\n/* ===',optimizerBegin):-1;
 const admissionBegin=sleepPlans?.indexOf('export interface StaticWakeAdmission {')??-1;
 const admissionEnd=admissionBegin>=0?sleepPlans.indexOf('\nasync function staticWakeAction(',admissionBegin):-1;
 if(sleepPlans)assert(sleepBegin>=0&&sleepEnd>sleepBegin&&readyBegin>=0&&readyEnd>readyBegin&&optimizerBegin>=0&&optimizerEnd>optimizerBegin,'APP_SLEEP_PLAN_COMPLETE_SOURCE');
 if(sleepPlans)assert(admissionBegin>=0&&admissionEnd>admissionBegin&&sleepPlans.indexOf('export interface StaticWakeAdmission {',admissionBegin+1)<0,'APP_SLEEP_PLAN_ADMISSION_SOURCE');
 const admission=sleepPlans?sleepPlans.slice(admissionBegin,admissionEnd).replace(/^export /gm,''):'';
 const optimizer=sleepPlans?sleepPlans.slice(optimizerBegin,optimizerEnd).replace('export async function','async function'):'';
 const unmountBegin=app.indexOf('  resumeLifecycleActive = false;'),unmountEnd=app.indexOf('  networkAccelerationWake.dispose();',unmountBegin);
 const stopBody=app.slice(unmountBegin,unmountEnd);
 const gameReadyWatch=app.match(/^  stopResumeGameReadinessWatch = subscribeGameTargetReadiness\(onResumeGameTargetReadiness\);$/m)?.[0]??'';
 const gameReadyStop=stopBody.match(/^  stopResumeGameReadinessWatch\?\.\(\); stopResumeGameReadinessWatch = null;$/m)?.[0]??'';
 assert.equal(!!gameReadyWatch,!!gameReadyStop,'APP_RESUME_GAME_READINESS_SUBSCRIPTION_AND_RETURN');
 const legacyReadyWatch=app.match(/stopResumeWatch = on<[^\n]+>\('power\.resume-ready', \(\{ generation \}\) => \{\r?\n[\s\S]*?\r?\n  \}\);/)?.[0]??'';
 const fanReadyWatch=app.match(/^  stopSharedFanWakeWatch = onSharedPowerLifecycle\(onSharedFanWake, \{[^}]+\}\);$/gm);
 assert.equal(fanReadyWatch?.length,1,'APP_RESUME_SHARED_FAN_READY_WATCH_UNIQUE');
 const source=`
const calls: any[] = [], retries: any[] = [];
let observedSharedPower: any = null;
const getSharedPowerLifecycle=()=>ports.sharedSnapshot?.()??observedSharedPower;
const isUiPowerReady=(state:any)=>ports.videoReady?.(state)??(!!state&&state.known!==false&&state.phase==="ready"&&state.notificationPending!==true&&state.scopeReadbackPending!==true);
const onFanPhysicalSuspending=(_notice:any)=>{};
const isGameStatusCurrent=()=>ports.gameReady?.()??true;
const subscribeGameTargetReadiness=(callback:any)=>ports.subscribeGameReadiness?.(callback)??(()=>{});
const fanWakeRequests=new Map();
const rememberFanWakeRequest=(generation:number)=>{if(!fanWakeRequests.has(generation))fanWakeRequests.set(generation,{generation,cancellationRevision:0});return fanWakeRequests.get(generation);};
const requestSharedPowerLifecycleReadyConfirmation=(listener:any)=>ports.confirmReady?.(listener)??(()=>{});
const requestSharedPowerLifecycleReconcile=(reason:string)=>ports.reconcile?.(reason);
let latestResumeGeneration=0,committedResumeGeneration=0,resumeLifecycleActive=true,resumeWorkAllowed=false;
${followupDeclaration}
let resumeRetryTimer:any=null,resumeVideoTimer:any=null;
${observationDeclaration}
${scopeDeclaration}
${app.match(/^  let sharedVideoPower: [^\r\n]+;/m)?.[0]??''}
type SharedPowerLifecycleSnapshot=any;
const sameBackgroundSleep=(a:any,b:any)=>ports.sameBackgroundSleep?.(a,b)??(!!b&&!b.scopeReadbackPending&&isSharedPowerLifecycleAdmitted(b)&&a.generation===b.generation&&a.suspendSerial===b.suspendSerial&&a.observedNotificationSequence===b.observedNotificationSequence&&(a.admissionRevision??0)===(b.admissionRevision??0));
const backgroundSource={value:ports.backgroundSource??'fixed'},backgroundKind={value:'video'},dynamicBackgroundActive={value:true},lastFixedBackgroundState=null;
const applyBackgroundState=(_value:any,source:any)=>{backgroundSource.value=source;ports.backgroundApply?.(source);};
${backgroundDeclaration}
const resumeRetryCounts=new Map<number,number>(),publicResumeQueue=createPowerResumeQueue();
const resumeQueue=ports.queueOwner?{invalidate(){publicResumeQueue.invalidate();},run(g:any,work:any,continueWork:any){return publicResumeQueue.run(g,(current:any)=>{ports.queueOwner(g,current);return work(current);},continueWork);}}:publicResumeQueue;
const onAcPower={value:true},documentVisible={value:true},nativeWindowVisible={value:true},backgroundVideoSuspended={value:false};
const CustomEvent=class {detail:any;constructor(_name:any,options:any){this.detail=options.detail;}};
const timers=new Map<number,any>();let nextTimer=0;
const window={setTimeout(fn:any,_ms:any){const id=++nextTimer;timers.set(id,fn);ports.timer?.(id,_ms,fn);return id;},clearTimeout(id:any){timers.delete(id);}};
const clearTimeout=(id:any)=>window.clearTimeout(id);
const networkAccelerationWake={schedule(g:any){calls.push(['network',g]);},observe(){},cancel(){}};
// PCIe startup has a separate fixture; keep it inert in the resume scheduler.
const ensureStartupPcie=(_state:any)=>{};
// The independent AC/DC performance task uses its own directed fixture.
const observePowerChangePerformanceRestore=(_state:any)=>{};
const continueGamepadTdp=(_state:any)=>{};
const continueMouseModeEvent=(_state:any)=>{};
let dynamicBackgroundGeneration=0,lastDynamicGameIdentity=null,dynamicBackgroundNoGameTimer=null;
${app.match(/^let dynamicBackgroundFollowup: [^\r\n]+;/m)?.[0]??''}
const isUiVisible=()=>ports.backgroundVisible?.()??true;
const dynamicBackgroundAllowed=()=>ports.backgroundAllowed?.()??true;
const detectGame=()=>ports.backgroundDetect?.()??Promise.resolve(null);
const isCurrentGameTarget=()=>true;
const onDynamicGameStatus=(game:any)=>{calls.push(['background-result',game]);};
type DynamicBackgroundFallback=any;
${backgroundQueue.replace('function requestSharedBackgroundRefresh(){','function requestSharedBackgroundRefresh(){\n  calls.push([\'background-refresh\']);')}
const tdpRuntimeStore={invalidatePower(){}};
const fanHostLifecycle={coordinatorSnapshot:{powerGeneration:0,wakeReadyGeneration:0},controlCancellationRevision:0,hasControlIntent:true,setPowerGeneration(_g:any){},observePowerBoundary(_p:any,_g:any){},async resumeAfterNativeReady(g:number){return ports.fanReady?.(g)??false;}};
const ensureFanAutoStart=()=>{};
const aiFanMockActive=false;
fanHostLifecycle.retryCrashRecoveryAfterOrdinaryReady=async()=>{};
const fanDiagnosticLog=()=>{};
const setFanControlActive=(_on:any)=>{};
const suspendBackgroundVideo=()=>ports.video?.('suspend'),resumeBackgroundVideo=()=>ports.video?.('resume'),reconcileBackgroundVideo=async()=>{},requestVideoPowerCheck=()=>{};
${sleepPlans?`${sleepDeclaration}
${readyBody}
${admission}
const getSleepPowerPlanOptimizationEnabled=()=>ports.sleepEnabled?.()??Promise.resolve(true);
const cachedSleepPowerPlanOptimizationEnabled=()=>ports.sleepEnabledCurrent?.()??true;
const getActiveScheme=()=>ports.activeScheme();
const readPowerPolicyIndex=(setting:any,ac:any)=>ports.policy(setting,ac);
const readPlanPowerIndex=(guid:any,sub:any,setting:any,ac:any)=>ports.plan(guid,sub,setting,ac);
const shell={run:(...args:any[])=>ports.shell(...args)};
const PW={WIN_BAL:'381b4222-f694-41f0-9685-ff5bb260df2e'};
${optimizer}`:'const sleepPlanOptimizationQueue={invalidate(){}}; let sleepPlanOptimizationRequest=null,sleepPlanOptimizationConfirmation=null; const retireSleepPowerPlanRead=()=>{}; const continueSleepPowerPlanOptimization=()=>{}; const scheduleSleepPowerPlanOptimization=()=>{ports.sleepPlan?.();};'}
const requestFanCommittedResume=(_g:any)=>{ports.fanCommitted?.(_g);};
const detectPowerModeReliable=()=>ports.mode?.()??Promise.resolve('ac');
const getFloatInfo=()=>({enabled:false});
const getPerformanceScheduleOwnership=(signal?:AbortSignal)=>ports.ownership?.(signal)??Promise.resolve('none');
const powerLifecycle={get(){return Promise.resolve(getSharedPowerLifecycle());},async completeResume(g:any,_meta:any,suspendSerial:any){
  calls.push(['commit',g]);return {generation:g,suspendSerial,...(await (ports.commit?.(g,suspendSerial)??{ok:true}))};
}};
const uiPowerReconciliation={reconcile(){}};
const resumeTdpDaemonAfterWake=async(required:any)=>{calls.push(['daemon',latestResumeGeneration]);return await (ports.daemon?.(required)??true);};
const requestGamePolicyTdpReconciliation=(g:any)=>{calls.push(['policy',g]);};
const reconcilePowerSchemeAfterWake=(ownsWake:()=>boolean):Promise<WakeSchemeResult>=>ports.scheme?.(ownsWake)??Promise.resolve('auto');
type WakeSchemeResult = 'yeman' | 'auto' | 'manual' | 'retry-on-ready' | 'unconfirmed';
type WakePerformanceResult = 'settled' | 'retry-on-ready' | 'retry-on-game-ready' | 'unconfirmed';
const restorePerformanceScheduleAfterWake=async(mode:any,dedicatedOnly:boolean,ownsWake:()=>boolean):Promise<WakePerformanceResult>=>{
  calls.push(['performance',latestResumeGeneration]);
  const result=await ports.performance?.(mode,{dedicatedOnly,automaticOnly:true,restoreRemembered:true,forceRemembered:true,ownsWake});
  return result==='retry-on-ready'||result==='retry-on-game-ready'||result==='unconfirmed'?result:'settled';
};
const LEGACY_CCD_UNDERVOLT_ACTIVE=false,applyCpuAutostart=async()=>{};
const scheduleResumeRetry=(generation:any,reason:any)=>{retries.push([generation,reason]);};
${chunks.map(c=>c.text).join('\n')}
let stopResumeWatch:any,stopSharedFanWakeWatch:any;
const on=(name:any,listener:any)=>ports.listen?.(name,listener);
${legacyReadyWatch}
function watchFan(onSharedPowerLifecycle:any){${fanReadyWatch[0]}}
${gameReadyWatch}
function observe(state:any){observedSharedPower=state;${body}}
return {calls,retries,observe,watchFan,ready:onPowerResumeReady,sharedOptions:${closing[1]??"{}"},requestSharedBackgroundRefresh,
holdBackground(){const power=getSharedPowerLifecycle();sharedMediaPending={notificationSequence:power?.observedNotificationSequence,admissionRevision:power?.admissionRevision??0};},
${app.includes('let dynamicBackgroundFollowup:')?'holdBackgroundFollowup(){const power=getSharedPowerLifecycle();dynamicBackgroundFollowup={generation:dynamicBackgroundGeneration,power};},':''}
stop(){stopResumeWatch?.();stopSharedFanWakeWatch?.();${sleepPlans?stopBody:'resumeLifecycleActive=false;resumePreparation?.abort.abort();resumePreparation=null;resumeQueue.invalidate();'+gameReadyStop}},
sleepSchedule:scheduleSleepPowerPlanOptimization,
sleepState(){return{pending:!!sleepPlanOptimizationRequest,confirming:typeof sleepPlanOptimizationConfirmation!=='undefined'&&!!sleepPlanOptimizationConfirmation};},
flushTimers(){const pending=[...timers.values()];timers.clear();for(const fn of pending)fn();},
state(){return{latest:latestResumeGeneration,committed:committedResumeGeneration,allowed:resumeWorkAllowed,followup:resumeFollowup?{generation:resumeFollowup.generation,completed:resumeFollowup.completed}:null};}};
`;
 return {source,bindings:{functions:chunks.map(({name,sha256})=>({name,sha256})),observationDeclaration:{sha256:crypto.createHash('sha256').update(observationDeclaration).digest('hex')},followupDeclaration:{sha256:crypto.createHash('sha256').update(followupDeclaration).digest('hex')},sharedCallback:{sha256:crypto.createHash('sha256').update(body).digest('hex'),begin:at,end:until},sleepPlan:sleepPlans?{declaration:sleepDeclaration,legacyReady:readyBody,optimizer,stopBody,scope:'Exact actual App queue and yeman optimizer; read/IPC dependency ports are inert; no Native or powercfg execution'}:null,scope:'Actual App source bodies; inert fan/network/media/settings/performance dependency ports; no mounted Vue or system operations'}};
}
