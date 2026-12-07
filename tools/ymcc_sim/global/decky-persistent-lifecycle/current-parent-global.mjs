import {startOwnedRawProducer,rawProgramLauncherDeclaration,verifyRawProducerBudget} from './raw-owned-producer.mjs';
export {verifyRawProducerCompletion,startOwnedRawProducer,rawProgramLauncherDeclaration} from './raw-owned-producer.mjs';
import {STEAM_LEASE_CASES} from '../../../decky_binding_steam_lease_selftest.mjs';
import {baselineEnvironment} from './baseline-environment.mjs';
import {nativeHealthCompileRequest,nativeRuntimeCompileRequest,nativeHealthEnvironment} from '../../optimization/release-resource-reference.mjs';
import {simulationCorePath,simulationNodePath,selectedNativeTools} from '../release-host-environment.mjs';
// Import is read-only. Business execution requires explicit --mode run.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {spawnSync,spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {readDeckyPersistentDeclarationInputs} from './adapter.mjs';
import {lifecycleContract} from './contract.mjs';
import {ownedToolDeclaration,OWNED_INPUTS} from './owned-adapter.mjs';
import {ORIGINAL_CASES,originalReadyConsumer,originalCommittedReadyConsumer,originalOfflineConsumer,originalManagedBackendConsumer,originalAggregateCases,validateOriginalResult,verifyOriginalFrozenSources} from './owned-run.mjs';
import {resourceZero,verifyDeferredResourceProof} from './typed-binding-gate.mjs';
import {validateTypedRuntimeParentReceipt} from './typed-runtime-parent.mjs';
import {validateTypedHealthCloseParentReceipt} from './typed-health-close-parent.mjs';
import {validateTypedAsyncRequestParentReceipt,validateTypedLegacySharedReference} from './typed-async-parent.mjs';
import {validateOwnedAsyncRequestParentReceipt} from './typed-owned-async-parent.mjs';
import {verifyBundledToolScope} from '../bundled-node-tool-authority.mjs';
import {lifecycleContractFingerprint} from '../capability-lifecycle/index.mjs';
export const MODULE='tools/ymcc_sim/global/decky-persistent-lifecycle';
export const WRAPPER=MODULE+'/current-parent-global.mjs';
export const PARENT_ID='plugins.decky-persistent-lifecycle';
const CANCELLATION_STAGE='current.typed-async-cancellation-regression';
const cancellationUnusedLoaderInputs=new Set(['PowerControl/decky/PluginLoader_noconsole.exe','PowerControl/decky/LICENSE.decky-loader']);
export function parentRunEvidenceInputs(declaration,onlyStage){
 if(onlyStage===undefined)return declaration.evidenceInputs;
 assert.equal(onlyStage,CANCELLATION_STAGE,'UNKNOWN_PARENT_DIAGNOSTIC_STAGE');
 return declaration.evidenceInputs.filter(file=>!cancellationUnusedLoaderInputs.has(file));
}
const CANCELLATION_V1='diagnostic.typed-async-same-process-v1';
export const BUDGETS=Object.freeze({parent:480000,current:285000,baseline:240000,compile:60000,native:15000,crash_breaker:35000,binding_cancel:20000,javascript:60000,identity:45000});
export const CURRENT_IDS=Object.freeze([
 'native.exit-clears-owned-process-job-worker-event','native.explicit-off-and-fatal-off-veto-late-wakes','native.late-actual-recovery-callback-after-exit','native.committed-ready-executes-original-rebind-consumer','native.job-stop-failure-falls-back-to-owned-job-close','native.crash-budget-cannot-renew-on-recovery-or-unknown'
]);
export const TS_IDS=Object.freeze([
 'consumer.persistent-resource-classification','consumer.sleep-rejects-write-and-automatically-publishes-current-ready','negative.connected-without-ready-snapshot-is-not-health','negative.recorded-pre-sleep-ready-is-not-current-generation-health','consumer.exit-disposes-observers-and-delivered-late-recovery-callbacks','consumer.late-attach-resolution-cannot-recreate-stopped-host','consumer.transient-source-churn-recovers-through-original-two-retry-relay','consumer.transient-read-exception-does-not-self-recover','negative.relay-source-churn-exhausts-original-two-retry-budget','consumer.exception-exhausts-original-two-retry-budget','consumer.exception-late-retry-cannot-revive-paused-demand','consumer.exception-late-retry-cannot-revive-detached-peer','consumer.exception-late-retry-cannot-revive-disposed'
]);
export const TYPED_IDS=Object.freeze(ORIGINAL_CASES.map(row=>row.id));
export const EXACT_25=Object.freeze([...TYPED_IDS,...CURRENT_IDS,...TS_IDS]);
export const REQUIREMENTS=Object.freeze([
 ['destroyOnExit','acceptance.exit',[TYPED_IDS[0],CURRENT_IDS[0],TS_IDS[4],TS_IDS[5]]],
 ['destroyWhenStopStalls','acceptance.stalled-stop',[TYPED_IDS[1],TYPED_IDS[2],CURRENT_IDS[4],TS_IDS[4]]],
 ['preventResurrectionAfterExit','acceptance.late-after-exit',[TYPED_IDS[1],TYPED_IDS[2],CURRENT_IDS[2],TS_IDS[4],TS_IDS[5]]],
 ['explicitOffStaysOff','acceptance.explicit-and-fatal-off',[TYPED_IDS[3],CURRENT_IDS[1],TS_IDS[4]]],
 ['recoverAfterSleep','acceptance.sleep-ready-health',[TYPED_IDS[4],TYPED_IDS[5],CURRENT_IDS[3],TS_IDS[1],TS_IDS[2],TS_IDS[3]]],
 ['recoverAfterTransientFailure','acceptance.transient-failure',[TS_IDS[7],TS_IDS[6],TS_IDS[9],...TS_IDS.slice(10)]],
 ['respectRecoveryLimits','acceptance.recovery-limits',[CURRENT_IDS[5],TS_IDS[8],TS_IDS[9]]]
]);
const HOST_JS_REGRESSION='decky_sidebar_host_selftest';
export const JS_REGRESSIONS=Object.freeze(['decky_loader_official_selftest','decky_sidebar_safety_selftest','decky_sidebar_client_selftest',HOST_JS_REGRESSION,'decky_sidebar_hang_recovery_selftest','decky_sidebar_stability_matrix_selftest']);
export function originalJsRegressionArgs(repo,name,artifact){
 assert(JS_REGRESSIONS.includes(name),'UNREGISTERED_JS_REGRESSION');
 const entry=path.join(repo,'tools',name+'.mjs');
 return name==='decky_sidebar_host_selftest'?[entry]:[entry,artifact];
}
export function parseOriginalHostProof(stdout){
 const rows=stdout.replace(/^\uFEFF/,'').trimEnd().split(/\r?\n/);
 const start=rows.findLastIndex(line=>line.startsWith('{'));
 assert(start>=0,'ORIGINAL_HOST_REPORT_MISSING');
 const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
 const report=value=>object(value)&&(Array.isArray(value.cases)||Array.isArray(value.results))&&
  (Object.hasOwn(value,'status')||Object.hasOwn(value,'passed'));
 // Host logs one JSON object per measurement, then emits its terminal report.
 for(const line of rows.slice(0,start)){
  if(!line.trim())continue;
  const diagnostic=JSON.parse(line);
  assert(object(diagnostic)&&!report(diagnostic),'ORIGINAL_HOST_DIAGNOSTIC_OR_DUPLICATE_REPORT');
 }
 const proof=JSON.parse(rows.slice(start).join('\n'));
 assert(report(proof),'ORIGINAL_HOST_REPORT_REQUIRED');
 return proof;
}
export const NATIVE_REGRESSIONS=Object.freeze([
 {name:'runtime',source:'tools/decky_sidebar_runtime_selftest.cpp',runMs:15000,legacy:true},
 {name:'recovery',source:'tools/decky_sidebar_recovery_selftest.cpp',runMs:15000,legacy:false},
 {name:'health',source:'tools/decky_sidebar_health_selftest.cpp',runMs:15000,legacy:false},
 {name:'health_close',source:'tools/decky_sidebar_health_close_selftest.cpp',runMs:15000,legacy:true,argument:'health-close-fixture'},
 {name:'crash_breaker',source:'tools/decky_sidebar_crash_breaker_selftest.cpp',runMs:35000,legacy:true,argument:'crash-fixture'},
 {name:'binding_cancel',source:'tools/decky_binding_cancel_selftest.cpp',runMs:20000,legacy:true,argument:'binding-fixtures'}
]);
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const hash=file=>sha(fs.readFileSync(file));
const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const save=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n');};
const key=file=>path.resolve(file).toLowerCase();
const within=(root,file)=>key(file).startsWith(key(root)+path.sep);
const pin=file=>({path:path.resolve(file),sha256:hash(file)});
const pinSized=file=>{const content=fs.readFileSync(file);return {path:path.resolve(file),bytes:content.length,sha256:sha(content)};};
const slash=file=>file.replaceAll('\\','/');
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
function relative(file){assert(typeof file==='string'&&!path.isAbsolute(file)&&!file.split(/[\\/]/).some(p=>!p||p==='..'),'RELATIVE_SOURCE_REQUIRED');return slash(file);}
function natural(value){return Number.isSafeInteger(value)&&value>=0;}
// Required failures stop later work; expected negatives remain owned by their original action.
export function createRequiredStageGuard({cases,recordFailure,recordStop,collectAfterFailure=false}={}){
 assert(Array.isArray(cases)&&typeof recordFailure==='function'&&typeof recordStop==='function','REQUIRED_STAGE_GUARD_CALLBACKS');
 assert.equal(typeof collectAfterFailure,'boolean','REQUIRED_STAGE_GUARD_MODE');
 return async(id,action,{mandatory=false}={})=>{
  const before=cases.length;let value,error,threw=false;
  try{value=await action();}catch(caught){threw=true;error=caught;recordFailure(id,caught);}
  const failed=cases.slice(before).filter(row=>row.passed!==true).map(row=>row.id);
  if(threw||failed.length){
   if(collectAfterFailure&&!mandatory)return threw?null:value;
   const failure=threw?error:new Error('REQUIRED_STAGE_REPORTED_FAILURE '+id);
   recordStop({id,caseIds:failed,error:failure});
   throw failure;
  }
  return value;
 };
}
// Optional raw launcher is used only for the two independent initial producers.
// Successful baseline completion keeps native -> baseline validation order.
export async function raceInitialProducerFailure(native,baseline){
 const outcome=(producer,kind)=>producer.wait().then(proof=>({kind,proof}),cause=>({kind,cause,rejected:true}));
 const first=await Promise.race([outcome(native,'native'),outcome(baseline,'baseline')]);
 if(first.kind!=='baseline')return null;
 if(first.rejected)return first;
 try{naturalExit(first.proof,0);return null;}catch(cause){return {...first,cause};}
}
// Scheduling hint only; the baseline still requires its full terminal proof.
function initialPackageRelease(root){
 const processFile=path.join(root,'package-maintenance-process.json');
 const resultFile=path.join(root,'package-maintenance','result.json');
 try{
  const executionBytes=fs.readFileSync(ownedFile(root,processFile));
  const resultBytes=fs.readFileSync(ownedFile(root,resultFile));
  const execution=JSON.parse(executionBytes.toString('utf8'));
  const result=JSON.parse(resultBytes.toString('utf8').replace(/^\uFEFF/,''));
  if(execution.status!==0||execution.timedOut!==false||execution.error!==null||execution.signal!==null||
    execution.stageBudgetMs!==45000||execution.runBudgetMs!==40000||execution.cleanupReserveMs!==5000||
    !Number.isFinite(execution.elapsedMs)||execution.elapsedMs<0||execution.elapsedMs>execution.stageBudgetMs||
    execution.source?.sha256!==execution.sourceSha256After||!digest(execution.sourceSha256After)||
    result.status!=='PASS'||result.complete!==true||result.pass!==true)return null;
  return {releasedBy:'package-process-exited',process:{path:processFile,sha256:sha(executionBytes)},result:{path:resultFile,sha256:sha(resultBytes)}};
 }catch(error){
  // Missing or in-progress JSON is not a stage release. A malformed or stray
  // side file cannot waive the original owned terminal/required gate.
  if(error.code==='ENOENT'||error instanceof SyntaxError||error.code==='ERR_ASSERTION')return null;
  throw error;
 }
}
export function initialResourceRelease(root){
 const rows=[];
 try{
  const files=['cache','worker'].map(family=>[family,ownedFile(root,path.join(root,`resource-${family}-process.json`))]);
  for(const [family,file] of files){
   const stat=fs.statSync(file);
   if(!stat.isFile()||stat.size>8*1024*1024)return null;
   const bytes=fs.readFileSync(file),proof=JSON.parse(bytes.toString('utf8'));
   const job=proof.rawExecution?.job;
   if(proof.id!==`resource-${family}`||proof.exitCode!==0||proof.error!==null||proof.timedOut!==false||proof.outputTruncated!==false||
    proof.rawExecution.collectionComplete!==true||job?.activeProcessesFinal!==0||job.zeroObservedBeforeDispose!==true||job.disposed!==true||job.cleanupError!==null)return null;
   rows.push({path:file,sha256:sha(bytes)});
  }
  return rows;
 }catch(error){
  if(error.code==='ENOENT'||error instanceof SyntaxError||error.code==='ERR_ASSERTION')return null;
  throw error;
 }
}
export async function waitForInitialPackageWindow(baseline,root,deadlineEpochMs){
 assert(natural(deadlineEpochMs),'INITIAL_BASELINE_DEADLINE_REQUIRED');
 let settled=null,packageHint=null;
 const observe=outcome=>{if(Date.now()<=deadlineEpochMs)settled=outcome;};
 baseline.wait().then(proof=>observe({proof}),cause=>observe({cause,rejected:true}));
 await Promise.resolve();
 for(;;){
  if(settled)return {releasedBy:'baseline-terminal',outcome:settled};
  const remaining=deadlineEpochMs-Date.now();
  if(remaining<=0)return {releasedBy:'baseline-package-window-expired',outcome:{rejected:true,cause:new Error('INITIAL_BASELINE_PACKAGE_WINDOW_EXPIRED')}};
  packageHint??=initialPackageRelease(root);
  const resources=packageHint&&initialResourceRelease(root);
  if(resources&&Date.now()<deadlineEpochMs)return {...packageHint,releasedBy:'resource-processes-exited',resources};
  await delay(Math.min(remaining,100));
 }
}
// The package receipt releases scheduling, not the producer's terminal deadline.
function boundInitialProducerWait(pending,deadlineEpochMs,id){
 let timer;
 const wait=new Promise((resolve,reject)=>{
  const expire=()=>reject(new Error('INITIAL_PRODUCER_TERMINAL_DEADLINE_EXHAUSTED:'+id));
  timer=setTimeout(expire,Math.max(0,deadlineEpochMs-Date.now()));
  Promise.resolve().then(()=>pending.wait()).then(proof=>{
   if(Date.now()>deadlineEpochMs)expire();else resolve(proof);
  },reject);
 }).finally(()=>clearTimeout(timer));
 wait.catch(()=>{}); // The stage may fail before it consumes this observation.
 return {wait:()=>wait,cancel:()=>pending.cancel(),get pid(){return pending.pid;}};
}
// Request cancellation for all owned producers before waiting on any one of them.
export async function collectInitialProducersAfterFailure(producers,recordProof,recordCleanupError,deadlineEpochMs){
 assert(natural(deadlineEpochMs),'INITIAL_PRODUCER_CLEANUP_DEADLINE_REQUIRED');
 const pending=producers.flatMap((producer,index)=>producer?[{producer,index}]:[]);
 if(pending.length===0)return;
 const tasks=pending.map(slot=>{
  const observe=outcome=>{if(Date.now()<=deadlineEpochMs)slot.outcome=outcome;};
  try{return Promise.resolve(slot.producer.cancel()).then(proof=>observe({proof}),error=>observe({rejected:true,error}));}
  catch(error){slot.outcome={rejected:true,error};return Promise.resolve();}
 });
 let timer;
 const remaining=deadlineEpochMs-Date.now();
 if(remaining>0){
  try{await Promise.race([Promise.all(tasks),new Promise(resolve=>{timer=setTimeout(resolve,remaining);})]);}
  finally{clearTimeout(timer);}
 }
 for(const slot of pending){
  if(!slot.outcome){recordCleanupError(new Error('INITIAL_PRODUCER_CLEANUP_DEADLINE_EXHAUSTED: slot='+slot.index+' pid='+(slot.producer.pid??'unknown')));continue;}
  if(slot.outcome.rejected){recordCleanupError(slot.outcome.error);continue;}
  try{recordProof(slot.outcome.proof);}catch(cleanup){recordCleanupError(cleanup);}
 }
}



export function sourceMap(rows,{duplicates=false}={}){
 assert(Array.isArray(rows)&&rows.length>0,'SOURCE_ROWS_REQUIRED');const map=new Map();
 for(const row of rows){const file=relative(row.path);assert(digest(row.sha256),'SOURCE_DIGEST_REQUIRED');if(map.has(file))assert(duplicates&&map.get(file)===row.sha256,'DUPLICATE_OR_CONFLICTING_SOURCE:'+file);map.set(file,row.sha256);}return map;
}
export function naturalExit(process,expected){
 assert.equal(process.exitCode,expected,'UNEXPECTED_CHILD_EXIT');
 for(const field of ['error','signal','launchError','timedOut','outputTruncated'])assert(!process[field],'CHILD_PROCESS_'+field.toUpperCase());
 assert(natural(process.elapsedMs)&&process.elapsedMs<=process.timeoutMs,'CHILD_ELAPSED_EXCEEDS_BUDGET');
}
export function dispatchDeckyStage({startedAt,deadline,budget},observe,launch,now=Date.now){
 allocateBudget(startedAt,now(),budget,deadline);
 const observed=observe();
 const begin=now(),allocation=allocateBudget(startedAt,begin,budget,deadline);
 return {begin,allocation,observed,child:launch(allocation.timeoutMs,begin)};
}
export function allocateBudget(startedAt,now,originalBudget,deadline=startedAt+BUDGETS.parent){
 assert(natural(now)&&natural(startedAt)&&now>=startedAt&&natural(originalBudget)&&originalBudget>0,'INVALID_BUDGET');
 const remaining=Math.min(deadline,startedAt+BUDGETS.parent)-now;assert(remaining>0,'PARENT_DEADLINE_EXHAUSTED');return {originalMs:originalBudget,timeoutMs:Math.min(originalBudget,remaining),parentRemainingMs:remaining,clipped:remaining<originalBudget};
}

export function deckyParentDeadline(startedAt,inherited){
 if(inherited===undefined)return startedAt+BUDGETS.parent;
 const end=Number(inherited);
 assert(/^[1-9]\d*$/.test(inherited)&&Number.isSafeInteger(end),'DECKY_INVALID_INHERITED_DEADLINE');
 return Math.min(startedAt+BUDGETS.parent,end);
}

export function requireSerialBaselineBudget(now,deadline=process.env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS,localDeadline=Infinity){
 const end=deadline===undefined?Infinity:Number(deadline);
 assert(deadline===undefined||(Number.isSafeInteger(end)&&end>0),'DECKY_INVALID_INHERITED_DEADLINE');
 const remaining=Math.min(end,localDeadline)-now;
 assert(remaining>BUDGETS.baseline,`DECKY_SERIAL_BASELINE_BUDGET_REQUIRED: remaining=${remaining} required>${BUDGETS.baseline}`);
}
export function validateCurrentEnvelope(value,process){
 naturalExit(process,2);assert(process.timeoutMs<=BUDGETS.current,'CURRENT_WRAPPER_BUDGET_EXPANDED');
 assert(!value.error,'UNEXPECTED_CURRENT_TOP_ERROR');assert(value.cases.every(c=>!c.error&&c.measurements?.acceptance!==false),'UNEXPECTED_CURRENT_CASE_ERROR');
 assert.equal(value.schemaVersion,1);assert.equal(value.id,'plugins.decky-current-parent-migration');assert.equal(value.status,'INCOMPLETE');assert.equal(value.passed,false);
 assert.equal(value.selectedCasesPassed,true);assert.equal(value.allSevenObservationsPassed,true);assert.equal(value.fullPersistentAcceptance,false);
 assert.equal(value.sourceUnchanged,true);assert.equal(value.toolsUnchanged,true);assert.deepEqual(value.sourceChanges,[]);assert.deepEqual(value.toolChanges,[]);
 assert.deepEqual(value.originalBudgets,{compileMs:60000,nativeMs:45000,typedWrapperMs:135000,fullBaselineMs:240000});assert.equal(value.maxArtifactInputs,3072);
 assert.deepEqual(value.cases.map(c=>c.id),EXACT_25,'EXACT_25_MEMBERSHIP_OR_ORDER_CHANGED');assert(value.cases.every(c=>c.passed===true),'CURRENT_CASE_FAILED');
 assert.deepEqual(value.summary,{cases:25,passed:25,failed:[],requirements:{PASS:7,FAIL:0,INCOMPLETE:0}});
 assert.equal(value.originalBaseline.status,'NOT_RUN','CURRENT_CHILD_MUST_NOT_CLAIM_BASELINE');
 assert.equal(value.requirements.length,7);for(let i=0;i<7;i++){
  const [requirement,,ids]=REQUIREMENTS[i],row=value.requirements[i];assert.equal(row.requirement,requirement);assert.equal(row.status,'PASS');assert.deepEqual(row.caseIds,ids);assert.deepEqual(row.failedOrMissingCaseIds,[]);assert.deepEqual(row.gaps,[]);
  assert.deepEqual(row.observations.map(x=>x.caseId),ids);for(const observation of row.observations){const c=value.cases.find(c=>c.id===observation.caseId);assert.deepEqual(observation.measurements,c.measurements);assert.deepEqual(observation.evidence,c.evidence);}
 }
 const phases=[['original-typed',135000],['current-native-compile',60000],['current-native',45000],['current-consumer',45000]];
 assert.deepEqual(value.executions.map(p=>p.id),phases.map(p=>p[0]));for(let i=0;i<phases.length;i++){naturalExit(value.executions[i],0);assert.equal(value.executions[i].timeoutMs,phases[i][1]);}
 assert.equal(value.physicalSleepPerformed,false);assert.equal(value.officialLoaderExecuted,false);assert.equal(value.installedApplicationsStarted,false);assert.equal(value.realSteamOrDeviceActions,0);
 return value;
}
export function validateBaselineReceipt(value,process,beforeSources,requiredSources,parentBudgetMs=BUDGETS.parent){
 naturalExit(process,0);assert.equal(process.id,'original.plugins.decky-update-recovery');assert.equal(process.originalBudgetMs,240000);if(process.rawExecution!==undefined){
  const budget=verifyRawProducerBudget(process,BUDGETS.baseline,parentBudgetMs);assert.equal(budget.allocatedBudgetMs,BUDGETS.baseline,'REUSE_REQUIRES_FULL_ORIGINAL_BUDGET');
  verifyFile(process.originalResult);assert.deepEqual(value,read(process.originalResult.path),'BASELINE_RAW_RESULT_MISMATCH');
 }else assert.equal(process.timeoutMs,240000,'REUSE_REQUIRES_FULL_ORIGINAL_BUDGET');
 assert.equal(value.fieldRegression,'decky-update-disconnect-20261020','BASELINE_PRODUCER_IDENTITY');assert(natural(value.nativeChecks)&&value.nativeChecks>0,'BASELINE_NATIVE_ASSERTIONS_REQUIRED');
 assert.equal(value.passed,true,'BASELINE_ORIGINAL_FAIL');assert.equal(value.inputsUnchanged,true);assert(!value.error,'BASELINE_ORIGINAL_ERROR');
 const rows=sourceMap(value.sourceInputs,{duplicates:true});for(const [file,digest]of rows)assert.equal(beforeSources.get(file),digest,'BASELINE_SOURCE_NOT_PREBOUND_OR_CHANGED:'+file);
 const proof=sourceMap(process.boundSourceInputs);for(const [file,digest]of proof)assert.equal(beforeSources.get(file),digest,'BASELINE_PROOF_SOURCE_CHANGED:'+file);for(const file of requiredSources)assert.equal(proof.get(file),beforeSources.get(file),'BASELINE_EXECUTION_SOURCE_PROOF_MISSING:'+file);
 assert.equal(value.realSteamActions,0);assert.equal(value.userSettingsWrites,0);assert.equal(value.hardwareWrites,0);return value;
}
export function verifyCompoundRecovery(s,{required=false}={}){
 if(!Object.hasOwn(s,'compoundRecovery')&&!Object.hasOwn(s,'exitAfterRecovery')){
  assert(!required,'DECKY_COMPOUND_RECOVERY_REQUIRED');
  return;
 }
 const cycles=s.compoundRecovery,exit=s.exitAfterRecovery;
 assert(s.initialNativeCommittedGeneration===2&&natural(s.automaticSnapshots)&&s.automaticSnapshots>0&&
  s.explicitReadRequestsAfterReady===0&&s.writesWhileSleeping===0,'DECKY_AUTOMATIC_READY_EVIDENCE');
 const denial=s.ownerDenial;
 assert(denial?.type==='reply'&&denial.id==='held:1'&&typeof s.runId==='string'&&s.runId.length>0&&
  denial.runId===s.runId&&denial.ok===false,'DECKY_SLEEP_WRITE_DENIAL_EVIDENCE');
 assert(Array.isArray(cycles)&&cycles.length===12&&cycles.every((row,i)=>row.generation===i+3&&
  row.healthy===true&&row.automaticReadySnapshots===1&&row.writes===0),'DECKY_COMPOUND_WAKE_EVIDENCE');
 assert(s.expectedGeneration===14&&s.observedGeneration===14&&exit?.lastHealthyGeneration===14&&
  exit.retiredReadyGeneration===15&&exit.lateRetryCallbacksDelivered===1&&exit.lateCommittedReadyDelivered===1&&
  exit.terminalConnected===false&&['reopenedSockets','newDeliveries','newReplies','newRequests','writes'].every(k=>exit[k]===0),
 'DECKY_COMPOUND_EXIT_EVIDENCE');
 for(const k of ['remainingAfterExit','remainingAfterLate'])assert.deepEqual(exit[k],{timers:0,subscriptions:0},'DECKY_COMPOUND_EXIT_RESOURCES');
}
export function aggregateSeven(value,{requireCompoundRecovery=false}={}){
 const rows=new Map(value.cases.map(c=>[c.id,c])),m=id=>{const row=rows.get(id);assert.equal(row?.passed,true,'AGGREGATION_CASE_NOT_PASS:'+id);return row.measurements;};
 const strictParent=s=>natural(s.parentHandlesBefore)&&s.parentHandlesBefore===s.parentHandlesAfter&&natural(s.parentThreadsBefore)&&s.parentThreadsBefore===s.parentThreadsAfter;
 const exit=m(CURRENT_IDS[0]),fallback=m(CURRENT_IDS[4]),late=m(CURRENT_IDS[2]),off=m(CURRENT_IDS[1]),limits=m(CURRENT_IDS[5]),js=m(TS_IDS[4]),attach=m(TS_IDS[5]);
 if(Object.hasOwn(off,'userOffSameRunCase')){
  assert.equal(off.userOffSameRunCase,CURRENT_IDS[0],'USER_OFF_SHARED_CASE_MISMATCH');
  assert.deepEqual(rows.get(CURRENT_IDS[1]).evidence,rows.get(CURRENT_IDS[0]).evidence,'USER_OFF_SHARED_EVIDENCE_MISMATCH');
  assert.deepEqual(off.userOff,exit,'USER_OFF_SHARED_MEASUREMENTS_MISMATCH');
 }
 for(const state of [exit.atExit,fallback.atExit,late.atExit,off.userOff.atExit,off.fatalOff.atExit,limits.atExit,limits.explicitOwnerAtExit])assert(resourceZero(state),'MEASURED_NATIVE_RESOURCES_NOT_ZERO');
 for(const measurement of [exit,fallback,late,off.userOff,off.fatalOff,limits])assert(strictParent(measurement),'STRICT_PARENT_RESOURCE_EQUALITY');
 for(const id of [TYPED_IDS[1],TYPED_IDS[2]]){const s=m(id);assert(resourceZero(s.atDeadline));for(const field of ['completedBeforeFixtureRelease','fixtureReleaseUnsentAtMeasurement','ownedLoaderExited','bindingChildExited','descendantExited','cefUnaffected','lateRefreshRejected','lateRecoveryRejected'])assert.equal(s[field],true,field);assert.equal(s.deadlineMs,3200);assert(natural(s.stopMs)&&s.stopMs<3200);assert.equal(s.parentHandlesBefore,s.parentHandlesAfter);}
 assert.equal(fallback.deniedTerminateJobObjectCalls,2);assert.equal(fallback.ownedJobHandleLeasesBefore,2);assert.equal(fallback.closedOwnedJobHandles,2);assert.equal(fallback.lastKillOnCloseHandleClosed,1);assert.equal(fallback.directDescendantTerminateProcessCalls,0);assert.equal(fallback.remainingOwnedJobHandleLeases,0);
 for(const field of ['fallbackExercised','fallbackOwnedOnly','ownedDescendantAliveBeforeLastJobClose','ownedLoaderExited','ownedDescendantExited','sentinelAliveAfterStop','sentinelInSeparateOwnedJob'])assert.equal(fallback[field],true,field);
 assert.equal(fallback.sentinelInRuntimeJob,false);assert.equal(fallback.deadlineMs,4500);assert(natural(fallback.elapsedMs)&&fallback.elapsedMs<4500);
 assert.equal(limits.attempts,5);assert.equal(limits.maxAttempts,5);assert.equal(limits.secondBudgetAttempts,5);assert.equal(limits.ownedInertLoaderLaunches,12);assert.equal(limits.ownedInertProcesses.length,12);
 for(const field of ['limitReached','verifiedNewSessionResetExecuted','explicitEnableResetExecuted','explicitOffHonored','everyOwnedChildExited','tenRealCrashExitCodesAre37'])assert.equal(limits[field],true,field);
 assert.equal(limits.additionalStarts,0);assert.equal(limits.startsAfterOff,0);
 for(const owner of ['verified-session','explicit-enable']){const own=limits.ownedInertProcesses.filter(p=>p.owner===owner);assert.deepEqual(own.map(p=>p.sequence),[1,2,3,4,5,6]);assert(own.every(p=>p.exited===true&&natural(p.pid)&&p.pid>0));assert(own.slice(0,5).every(p=>p.exitCode===37));}
 for(const j of [js,attach]){assert.equal(j.remainingOwnedResources.timers,0);assert.equal(j.remainingOwnedResources.subscriptions,0);assert.equal(j.restartsAfterExit,0);assert(j.lateCallbacksDelivered>0);}
 const resources={processes:0,handles:0,workers:0,timers:js.remainingOwnedResources.timers,subscriptions:js.remainingOwnedResources.subscriptions};
 const resourceDerivation='Actual native resourceZero and exact owned process waits; Runtime joined worker, strict parent thread/handle equality; actual TS timer and observer counters. Independent CEF sentinel excluded.';
 const merged={
  destroyOnExit:{...exit,remainingOwnedResources:resources,ownerRevoked:exit.ownerRevoked&&js.ownerRevoked,bounded:exit.bounded&&js.bounded,resourceDerivation},
  destroyWhenStopStalls:{...fallback,remainingOwnedResources:resources,resourceDerivation,currentTypedCaseIds:[TYPED_IDS[1],TYPED_IDS[2]],typedDeadlineMs:3200},
  preventResurrectionAfterExit:{...late,remainingOwnedResources:resources,lateCallbacksDelivered:late.lateCallbacksDelivered+js.lateCallbacksDelivered+attach.lateCallbacksDelivered,restartsAfterExit:late.additionalStarts+js.restartsAfterExit+attach.restartsAfterExit,resourceDerivation},
  explicitOffStaysOff:{desiredEnabled:!(off.explicitOffHonored&&off.fatalOffHonored&&off.userOff.ownerRevoked&&off.fatalOff.ownerRevoked),lateCallbacksDelivered:off.userOff.lateCallbacksDelivered+off.fatalOff.lateCallbacksDelivered+js.lateCallbacksDelivered,restartsAfterExit:off.userOff.additionalStarts+off.fatalOff.additionalStarts+js.restartsAfterExit,userOff:off.userOff,fatalOff:off.fatalOff},
  recoverAfterSleep:{...m(TS_IDS[1]),committedReady:m(CURRENT_IDS[3]),typedReady:m(TYPED_IDS[4]),retainedReady:m(TYPED_IDS[5])},
  recoverAfterTransientFailure:{...m(TS_IDS[7]),relayChurn:m(TS_IDS[6]),exceptionRetryBudget:m(TS_IDS[9])},
  respectRecoveryLimits:{...limits,relayChurnBudget:m(TS_IDS[8]),relayExceptionBudget:m(TS_IDS[9])}
 };
 for(const requirement of ['recoverAfterSleep','recoverAfterTransientFailure']){const s=merged[requirement];for(const field of ['desiredEnabled','recovered','healthObserved','currentGeneration'])assert.equal(s[field],true,'CURRENT_HEALTH_REQUIRED:'+field);assert(natural(s.attempts)&&s.attempts>0&&natural(s.maxAttempts)&&s.maxAttempts>=s.attempts,'RECOVERY_BUDGET_MEASUREMENT');assert.equal(s.unconfirmedWritesReplayed,0);}
 assert.equal(merged.recoverAfterSleep.sleepObserved,true);assert.equal(merged.recoverAfterSleep.readyGranted,true);
 verifyCompoundRecovery(merged.recoverAfterSleep,{required:requireCompoundRecovery});
 for(const requirement of ['destroyOnExit','destroyWhenStopStalls','preventResurrectionAfterExit']){assert.equal(merged[requirement].bounded,true);assert.equal(merged[requirement].ownerRevoked,true);}
 assert.equal(merged.explicitOffStaysOff.desiredEnabled,false);assert.equal(merged.explicitOffStaysOff.restartsAfterExit,0);assert.equal(merged.preventResurrectionAfterExit.restartsAfterExit,0);
 const acceptance=REQUIREMENTS.map(([requirement,id,caseIds])=>({id,name:id,passed:caseIds.every(id=>rows.get(id)?.passed===true),componentCaseIds:caseIds,measurements:merged[requirement],aggregationOnly:true}));
 return {cases:acceptance,observations:REQUIREMENTS.map(([requirement,caseId],i)=>({requirement,caseId,passed:acceptance[i].passed,measurements:acceptance[i].measurements}))};
}
export function coverageMap(old,currentCases){
 assert.equal(old.cases.length,47,'EXACT_HISTORICAL_47_REQUIRED');assert.equal(old.passed,false);assert.equal(old.status,'FAIL');assert.equal(old.summary.failed,3);
 assert.deepEqual(old.cases.filter(c=>c.passed!==true).map(c=>c.id),['native-persistent-execution','native.stalled-binding-stop-requires-fixture-release','acceptance.stalled-stop']);
 const actual=new Map(currentCases.map(c=>[c.id,c]));
 return old.cases.map((row,i)=>{
  let ids=[row.id],relation='ORIGINAL_REGRESSION';
  if(row.id==='native.stalled-binding-stop-requires-fixture-release'){ids=[TYPED_IDS[1],TYPED_IDS[2]];relation='HISTORICAL_CALLBACK_FAIL_RETAINED_TYPED_COUNTERPARTS_SEPARATE';}
  else if(row.id==='build.native-persistent'){ids=['current.native.entry'];relation='LEGACY_FIXTURE_BUILD_REPLACED_BY_CURRENT_TYPED_ENTRY';}
  else if(row.id==='native-persistent-execution'){ids=['current.native.entry'];relation='HISTORICAL_PROCESS_FAIL_RETAINED_CURRENT_PROCESS_SEPARATE';}
  else if(CURRENT_IDS.includes(row.id))relation='CURRENT_TYPED_PRODUCER_SAME_BEHAVIOR_CASE_ID';
  else if(TS_IDS.includes(row.id))relation='UNCHANGED_ORIGINAL_TS_CASE_ID_AND_ASSERTIONS';
  else if(row.id.startsWith('acceptance.'))relation='FRESH_CURRENT_MEASUREMENT_AGGREGATION';
  return {oldIndex:i+1,oldCaseId:row.id,oldPassed:row.passed,oldVerdictPreserved:true,relation,currentCaseIds:ids,currentCases:ids.map(id=>({id,status:actual.has(id)?actual.get(id).passed===true?'PASS':'FAIL':'NOT_RUN'})),originalFailurePromoted:false};
 });
}
export function legacyMigration(repo){
 return ['runtime','health_close','binding_cancel'].map(name=>{
  const source=NATIVE_REGRESSIONS.find(r=>r.name===name).source,text=fs.readFileSync(path.join(repo,source),'utf8');
  return {legacySource:source,sha256:hash(path.join(repo,source)),legacyMacro:/^\s*#define\s+YMCC_DECKY_RUNTIME_LEGACY_FIXTURE\b/m.test(text),status:'INCOMPLETE_TYPED_INVARIANTS_NOT_FULLY_MIGRATED',originalRegressionWillExecuteUnchanged:true,originalCompileOrExecutionFailureNeverMasked:true,
   exactOriginalCheckLabels:[...text.matchAll(/(?:check|need)\([^\n]*?,\s*"([^"]+)"\s*\)/g)].map(m=>m[1]),
   currentExecutableCounterparts:name==='runtime'?TYPED_IDS:name==='health_close'?[CURRENT_IDS[1],TYPED_IDS[3]]:[TYPED_IDS[1],TYPED_IDS[2]],
   remaining:name==='runtime'?'Original no-launch preflight/environment and callback-generation handoff/token invariants are not all proved by the six typed cases. Legacy callbacks cannot be current Runtime acceptance.':name==='health_close'?'Current scoped fatal OFF is exercised; old complete fault-close/re-enable sequence still requires reviewed typed equivalent.':'Owned typed process cancellation does not prove every old AsyncRequest silent HTTP/WS callback assertion. Original legacy test stays independent regression.',
   executableCommand:[process.execPath,path.join(repo,MODULE,'current-parent-native.mjs'),'--evidence-dir','<fresh core DeckyParentMigration-20261023 evidence>','--workspace-dir','<owned core DeckyParentMigration-20261023 work>'],promotionAllowed:false};
 });
}
export const PARENT_METADATA_FILES=Object.freeze(['SOURCE-PINS.json','TOOL-PINS.json','REGRESSION-COVERAGE.json','LEGACY-TYPED-MIGRATION.json','RAW-EVIDENCE.json','HISTORY.json']);
// Documents bind provenance and retained failures; they are not behavioral PASS
// receipts. Keep their bytes/verdicts, verify integrity, and gate the primary
// behavioral result on this complete metadata set.
export function verifyParentMetadata(out,report){
 const pins=[];
 for(const name of PARENT_METADATA_FILES){
  const file=ownedFile(out,path.join(out,name)),value=read(file);assert(value&&typeof value==='object','PARENT_METADATA_JSON_REQUIRED:'+name);
  if(name==='SOURCE-PINS.json')assert.deepEqual(value.map(({path,sha256})=>({path,sha256})),report.sourceInputs,'PARENT_METADATA_SOURCE_BINDING');
  if(name==='TOOL-PINS.json')assert.deepEqual(value,report.toolArtifacts,'PARENT_METADATA_TOOL_BINDING');
  if(name==='REGRESSION-COVERAGE.json'){assert.equal(value.oldFailsNotPromoted,true);assert.equal(value.historical47,47);}
  if(name==='LEGACY-TYPED-MIGRATION.json')assert.deepEqual(value,report.legacyTypedMigration,'PARENT_METADATA_MIGRATION_BINDING');
  if(name==='RAW-EVIDENCE.json'){assert.equal(value.rawVerdictsPreserved,true);assert.deepEqual(value.files,report.rawEvidence,'PARENT_METADATA_RAW_BINDING');for(const row of value.files)verifyFile(row);for(const row of value.processes){ownedFile(out,row.path);verifyFile(row);}}
  if(name==='HISTORY.json'){assert.equal(value.status,'HISTORICAL_FAIL_PRESERVED');assert(value.oldSummary.failed>0,'PARENT_HISTORY_FAILURE_MUST_REMAIN');for(const row of value.files)verifyFile(row);}
  pins.push({...pin(file),kind:'provenance-metadata',preservedVerdict:value.status??null});
 }
 return pins;
}

// Explicit launcher selection keeps ordinary hosts on their original sequential route.
// Its installed runtime and Add-Type reference assemblies are declared as tools once.

function requireDeclarationNode(){
 assert.equal(key(process.execPath),key(path.resolve(simulationNodePath())),'FIXED_NODE_REQUIRED');
}

export function parentDeclaration(repo){
 requireDeclarationNode();
 return buildParentDeclaration(repo,readDeckyPersistentDeclarationInputs(repo));
}

// Both views refer to the same update-recovery inputs for this invocation only.
export function currentParentRegistration(repo){
 const inputs=readDeckyPersistentDeclarationInputs(repo);
 try{requireDeclarationNode();return {legacy:inputs.legacy,current:buildParentDeclaration(repo,inputs)};}
 catch(error){return {legacy:inputs.legacy,blockedReason:'DECKY_CURRENT_PARENT_PREREQUISITE_UNAVAILABLE:'+error.message};}
}

function buildParentDeclaration(repo,{legacy:parent,baseline}){
 const tools=ownedToolDeclaration(repo,{includeAuthority:true});
 assert(!parent.blockedReason,parent.blockedReason);assert(!baseline.blockedReason,baseline.blockedReason);assert(!tools.blockedReason,tools.blockedReason);
 const inputs=new Set([WRAPPER,'tools/ymcc_sim/global/host-process.ps1','tools/ymcc_sim/optimization/release-baseline-reference.mjs','tools/ymcc_sim/optimization/release-resource-reference.mjs','tools/ymcc_sim/global/decky-update-recovery/package-fixture-tools.mjs','decky-plugin/plugin.json','tools/decky_update_release_gate.ps1','tools/decky-loader-upgrade.ps1','decky-plugin/vendor/DECKY-API-LOCK.json','decky-plugin/vendor/decky-api-1.1.3/dist/index.js','decky-plugin/vendor/decky-api-1.1.3/dist/types.js','decky-plugin/vendor/decky-api-1.1.3/LICENSE','decky-plugin/vendor/decky-api-1.1.3/package.json','tools/decky_binding_steam_lease_selftest.cpp','tools/decky_binding_steam_lease_selftest.mjs',...['typed-async-source-inputs.json','typed-owned-async-parent.mjs','typed-owned-async-native.mjs','typed-owned-async-request-regression.mjs','typed-owned-async-request-regression.cpp','typed-owned-async-request-regression.test.mjs','typed-owned-async-contract.json','typed-async-parent.mjs','typed-async-parent.test.mjs','typed-async-request-parent.mjs','typed-legacy-async-request-regression.mjs','typed-legacy-async-request-regression.cpp','typed-legacy-async-request-regression.test.mjs','typed-runtime-parent.mjs','typed-legacy-runtime-regression.mjs','typed-legacy-runtime-regression.cpp','typed-legacy-runtime-regression.test.mjs','typed-health-close-parent.mjs','typed-legacy-health-close-regression.mjs','typed-legacy-health-close-regression.cpp','typed-legacy-health-close-regression.test.mjs'].map(name=>MODULE+'/'+name),...parent.evidenceInputs,...baseline.evidenceInputs,baseline.path,MODULE+'/baseline-environment.mjs','tools/decky_update_recovery_selftest.mjs',...OWNED_INPUTS,MODULE+'/current-parent-native.mjs',MODULE+'/current-parent-native.cpp','tools/decky-loader-contract.mjs','PowerControl/decky/PluginLoader_noconsole.exe','PowerControl/decky/LICENSE.decky-loader','.gitattributes','scripts/bump-version.mjs',...JS_REGRESSIONS.map(n=>'tools/'+n+'.mjs'),...NATIVE_REGRESSIONS.map(n=>n.source)]);
 for(const directory of ['native','src/bridge','decky-plugin/src'])for(const name of fs.readdirSync(path.join(repo,directory)))if(/\.(h|cpp|js|tsx?)$/.test(name))inputs.add(directory+'/'+name);
 for(const directory of ['tools/ymcc_sim/global/decky-update-recovery','tools/ymcc_sim/global/decky-update-recovery/native-launch-noio'])for(const name of fs.readdirSync(path.join(repo,directory)))if(fs.statSync(path.join(repo,directory,name)).isFile())inputs.add(directory+'/'+name);
 // The baseline executes the original Trainer module, exit callback fixture and
 // Vue source bundles. Bind these data/config inputs BEFORE starting its child.
 for(const name of fs.readdirSync(path.join(repo,'PowerControl/Trainer')))if(/\.(?:ps1|psm1)$/.test(name))inputs.add('PowerControl/Trainer/'+name);
 for(const name of ['PowerControl/GameTitlePolicy.ps1','tools/steam_cssloader_exit_selftest.ps1','tools/steam_cssloader_exit_selftest.cpp','tools/steam_cssloader_exit_extract.mjs','tsconfig.json','tsconfig.node.json'])inputs.add(name);
 const resolveInput=base=>[base,...['.mjs','.js','.ts','.tsx','.vue','.json','.css','/index.mjs','/index.js','/index.ts'].map(ext=>base+ext)].find(p=>fs.existsSync(p)&&fs.statSync(p).isFile());
 const queue=[...inputs];for(let i=0;i<queue.length;i++){
  const file=path.join(repo,queue[i]);if(!/\.(mjs|cjs|js|ts|tsx|vue|cpp|h|inc)$/.test(file))continue;const text=fs.readFileSync(file,'utf8'),discovered=[];
  for(const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*|new URL\(\s*)['"]((?:\.|@\/)[^'"\r\n]+)['"]/g)){const specifier=m[1].split('?')[0],base=specifier.startsWith('@/')?path.resolve(repo,'src',specifier.slice(2)):path.resolve(path.dirname(file),specifier),target=resolveInput(base);if(target&&within(repo,target))discovered.push(slash(path.relative(repo,target)));}
  for(const m of text.matchAll(/^\s*#\s*include\s*"([^"\r\n]+)"/gm)){const found=[path.resolve(path.dirname(file),m[1]),...['native','deps/json','tools'].map(root=>path.resolve(repo,root,m[1]))].find(p=>within(repo,p)&&fs.existsSync(p)&&fs.statSync(p).isFile());if(found&&within(repo,found))discovered.push(slash(path.relative(repo,found)));}
  for(const m of text.matchAll(/['"]((?:src\/bridge|decky-plugin\/src|PowerControl)\/[^'"\r\n]+\.(?:tsx?|js|json))['"]/g))if(fs.existsSync(path.join(repo,m[1])))discovered.push(m[1]);
  for(const found of discovered)if(!inputs.has(found)){inputs.add(found);queue.push(found);}
 }
 const {authority}=tools;verifyBundledToolScope(authority,repo);
 const currentChildArtifactInputs=[...new Map([...tools.artifactInputs,...authority.tools.map(row=>row.path),process.execPath].map(file=>[key(file),path.resolve(file)])).values()];assert(currentChildArtifactInputs.length<=3072,'CURRENT_CHILD_TOOL_LIMIT');
 const rawProgramLauncher=rawProgramLauncherDeclaration();
 const artifactInputs=[...new Map([...tools.artifactInputs,...(rawProgramLauncher?.files??[]),...(baseline.artifactInputs??[]),...authority.tools.map(r=>r.path),process.execPath].map(file=>[key(file),path.resolve(file)])).values()];assert(artifactInputs.length<=3072,'TOOL_LIMIT');
 const resultFiles=['decky-persistent-lifecycle/result.json'];
 return {rawProgramLauncher,id:PARENT_ID,kind:'node',path:WRAPPER,args:['--mode','run','--evidence-dir','{outDir}/decky-persistent-lifecycle'],timeoutMs:BUDGETS.parent,inheritExecutionDeadline:true,scope:'behavioral-mock',evidenceInputs:[...inputs].sort(),artifactInputs,resultFiles,metadataFiles:PARENT_METADATA_FILES.map(p=>'decky-persistent-lifecycle/'+p),lifecycleContract,requiredComponentsRecommendation:['plugins.decky-owned-runtime-lifecycle'],requiredComponentsAreNotMutated:true,baselineRequiredSources:[...new Set([baseline.path,...baseline.evidenceInputs])].sort(),currentChildArtifactInputs,authority};
}
export function currentChildToolPins(declaration,parentToolPins){
 assert(Array.isArray(declaration.currentChildArtifactInputs)&&declaration.currentChildArtifactInputs.length>0&&declaration.currentChildArtifactInputs.length<=3072,'CURRENT_CHILD_TOOL_SCOPE_REQUIRED');
 const result=new Map();for(const file of declaration.currentChildArtifactInputs){const k=key(file);assert(!result.has(k),'CURRENT_CHILD_TOOL_SCOPE_DUPLICATE');const row=parentToolPins.get(k);assert(row&&digest(row.sha256),'CURRENT_CHILD_TOOL_NOT_PREBOUND');result.set(k,row);}return result;
}
function verifyFile(row){assert(digest(row.sha256),'FILE_PIN_REQUIRED');assert.equal(hash(row.path),row.sha256,'EVIDENCE_FILE_CHANGED:'+row.path);return row;}
function exactTools(rows,map){assert.equal(rows.length,map.size,'TOOL_MEMBERSHIP_CHANGED');const seen=new Set();for(const row of rows){const k=key(row.path);assert(!seen.has(k),'DUPLICATE_TOOL');seen.add(k);assert.equal(map.get(k)?.sha256,row.sha256,'CHILD_TOOL_CHANGED');verifyFile(row);}}
function verifySourceRows(rows,map,{duplicates=false}={}){for(const [file,digest]of sourceMap(rows,{duplicates})){assert.equal(map.get(file),digest,'CHILD_SOURCE_NOT_PREBOUND:'+file);}}
function ownedFile(root,file){assert(within(root,file)&&key(fs.realpathSync(file))===key(file),'OWNED_EVIDENCE_PATH_REQUIRED:'+file);return file;}
export function validateGraph(file,sourcePins,toolPins){
 const graph=read(file);assert.equal(graph.Version,'1.2');for(const p of [graph.Data.Source,...graph.Data.Includes]){const row=sourcePins.get(key(p))??toolPins.get(key(p));assert(row,'UNDECLARED_COMPILER_INPUT:'+p);assert.equal(hash(p),row.sha256,'COMPILER_INPUT_CHANGED:'+p);}return pin(file);
}
function freeze(repo,paths,destination){const rows=[];for(const p of paths){relative(p);const source=path.join(repo,p);assert.equal(key(fs.realpathSync(source)),key(source),'SOURCE_REPARSE');const bytes=fs.readFileSync(source),target=path.join(destination,p);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes);assert.equal(hash(source),sha(bytes),'SOURCE_CHANGED_DURING_FREEZE');rows.push({path:p,sha256:sha(bytes),frozen:pin(target)});}return rows;}
export function verifyCurrentDisk(value,parentSources,toolPins,childRoot,work,repo=path.resolve(import.meta.dirname,'../../../..')){
 verifySourceRows(value.sourceInputs,parentSources);exactTools(value.toolArtifacts,toolPins);
 for(const phase of value.executions){verifyFile(phase.program);verifyFile(phase.stdout);verifyFile(phase.stderr);ownedFile(childRoot,phase.stdout.path);ownedFile(childRoot,phase.stderr.path);}
 const original=value.originalProducer,current=value.currentProducer;
 for(const row of [original.raw,original.result,original.sourcePins,original.exe,current.raw,current.exe,current.cef]){verifyFile(row);ownedFile(work,row.path);}
 const typed=read(original.raw.path),typedRun=read(original.result.path),fullOriginal=validateOriginalResult(typed,typedRun);assert.equal(fullOriginal.completeCurrentProducer,true,'CURRENT_COMPLETE_ORIGINAL_PRODUCER_REQUIRED');assert.equal(typed.passed,true);assert.equal(fullOriginal.failed,0);assert.deepEqual(value.originalSummary,fullOriginal);
 for(const c of originalAggregateCases(typed)){const delivered=value.cases.find(r=>r.id===c.id);assert.deepEqual(delivered.measurements,Object.fromEntries(Object.entries(c).filter(([k])=>!['id','passed'].includes(k))));assert.deepEqual(delivered.evidence,original.raw);}
 const originals=path.dirname(original.raw.path),frozen=read(original.sourcePins.path);
 ownedFile(work,path.join(originals,'source'));
 const sourcePins=new Map(Array.from(parentSources,([file,sha256])=>[file,{sha256}]));
 const {files:frozenMap,publicationPort}=verifyOriginalFrozenSources({repo,original:originals,frozen,originalRun:typedRun,sourcePins});
 assert.deepEqual(value.originalPublicationPort,publicationPort,'CURRENT_ORIGINAL_PUBLICATION_PROVENANCE');
 const readyConsumer=originalReadyConsumer(frozen.source);frozenMap.set(key(readyConsumer.path),readyConsumer);
 const generatedCommittedEvidence=[];
 if(fs.readFileSync(path.join(frozen.source,'tools/decky_binding_runtime_selftest.cpp'),'utf8').includes('#include "decky_wake_committed_consumer.inc"')){
  const committedReadyConsumer=originalCommittedReadyConsumer(frozen.source);
  assert.deepEqual(value.generatedCommittedReadyConsumer,committedReadyConsumer,'CURRENT_COMMITTED_READY_GENERATED_PROVENANCE');
  assert.equal(committedReadyConsumer.originSha256,parentSources.get('native/main.cpp'),'CURRENT_COMMITTED_READY_INCLUDE_SOURCE_CHANGED');
  ownedFile(work,committedReadyConsumer.path);frozenMap.set(key(committedReadyConsumer.path),committedReadyConsumer);generatedCommittedEvidence.push(pin(committedReadyConsumer.path));
 }
 // A frozen pre-offline producer has no such include. Current pinned source
 // does, so both its exact generated bytes and reported provenance are required.
 if(fs.readFileSync(path.join(frozen.source,'tools/decky_binding_runtime_selftest.cpp'),'utf8').includes('#include "decky_offline_consumers.inc"')){
  const offlineConsumer=originalOfflineConsumer(frozen.source);assert.deepEqual(value.generatedOfflineConsumer,offlineConsumer,'CURRENT_OFFLINE_GENERATED_PROVENANCE');
  assert.equal(offlineConsumer.originSha256,parentSources.get('native/main.cpp'),'CURRENT_OFFLINE_INCLUDE_SOURCE_CHANGED');frozenMap.set(key(offlineConsumer.path),offlineConsumer);
 }

 const generatedManagedEvidence=[];
 if(fs.readFileSync(path.join(frozen.source,'tools/decky_binding_runtime_selftest.cpp'),'utf8').includes('#include "decky_managed_backend_consumer.inc"')){
  const managedBackendConsumer=originalManagedBackendConsumer(frozen.source);
  assert.deepEqual(value.generatedManagedBackendConsumer,managedBackendConsumer,'CURRENT_MANAGED_BACKEND_GENERATED_PROVENANCE');
  for(const origin of managedBackendConsumer.sourceOrigins)assert.equal(origin.sha256,parentSources.get(origin.path),'CURRENT_MANAGED_BACKEND_INCLUDE_SOURCE_CHANGED:'+origin.path);
  ownedFile(work,managedBackendConsumer.path);ownedFile(work,managedBackendConsumer.metadata.path);
  frozenMap.set(key(managedBackendConsumer.path),managedBackendConsumer);generatedManagedEvidence.push(pin(managedBackendConsumer.path),managedBackendConsumer.metadata);
 }

 const proof=verifyDeferredResourceProof(typed,originals);ownedFile(work,proof.raw.path);
 assert.deepEqual(value.deferredResourceProof,proof,'Deferred source/result binding missing from original child');
 assert.deepEqual(original.deferredRaw,proof.raw,'Deferred raw identity missing from original producer');
 validateGraph(path.join(originals,'dependencies.json'),frozenMap,toolPins);const build=read(path.join(originals,'BUILD.json'));assert.equal(build.exit,0);assert.equal(build.error,null);assert.equal(toolPins.get(key(build.compiler))?.sha256,build.compilerSha256);
 const n=read(current.raw.path);assert.equal(n.schema,'ymcc.current-decky-parent-native.v1');assert.equal(n.passed,true);assert.equal(n.productCallbackMode,'typed-only; legacy macro absent');assert.equal(n.remainingTrackedJobHandles,0);assert.equal(n.resourceLedgerOverflow,false);assert.deepEqual(n.cases.map(c=>c.id),CURRENT_IDS);
 for(const c of n.cases){const delivered=value.cases.find(r=>r.id===c.id);assert.equal(c.passed,true);assert.deepEqual(delivered.measurements,c.measurements);assert.deepEqual(delivered.evidence,current.raw);}
 const nativeRoot=path.dirname(current.raw.path),graph=read(path.join(nativeRoot,'d.json')),actualSources=new Map();
 const currentReadyConsumer=originalReadyConsumer(path.join(nativeRoot,'s'));assert.equal(currentReadyConsumer.originSha256,parentSources.get('native/main.cpp'),'CURRENT_READY_INCLUDE_SOURCE_CHANGED');
 const currentCommittedReadyConsumer=originalCommittedReadyConsumer(path.join(nativeRoot,'s'));
 assert.deepEqual(value.generatedCurrentCommittedReadyConsumer,currentCommittedReadyConsumer,'CURRENT_NATIVE_COMMITTED_READY_GENERATED_PROVENANCE');
 assert.equal(currentCommittedReadyConsumer.originSha256,parentSources.get('native/main.cpp'),'CURRENT_NATIVE_COMMITTED_READY_INCLUDE_SOURCE_CHANGED');
 ownedFile(work,currentCommittedReadyConsumer.path);generatedCommittedEvidence.push(pin(currentCommittedReadyConsumer.path));
 for(const p of [graph.Data.Source,...graph.Data.Includes])if(within(nativeRoot,p)){
  ownedFile(work,p);assert(within(path.join(nativeRoot,'s'),p),'FROZEN_NATIVE_INPUT_REQUIRED');const sourceRelative=slash(path.relative(path.join(nativeRoot,'s'),p));
  if(parentSources.has(sourceRelative))assert.equal(hash(p),parentSources.get(sourceRelative),'FROZEN_CURRENT_SOURCE_CHANGED');else assert((key(currentReadyConsumer.path)===key(p)&&currentReadyConsumer.sha256===hash(p))||(key(currentCommittedReadyConsumer.path)===key(p)&&currentCommittedReadyConsumer.sha256===hash(p))||Object.values(value.nativeExtractions).some(x=>key(x.generated?.path??'')===key(p)&&x.generated.sha256===hash(p)),'UNBOUND_GENERATED_NATIVE_INPUT');actualSources.set(key(p),pin(p));
 }
 validateGraph(path.join(nativeRoot,'d.json'),actualSources,toolPins);
 for(const x of Object.values(value.nativeExtractions)){verifyFile(x.generated);assert.equal(parentSources.get(relative(x.path)),x.sha256,'EXTRACTION_SOURCE_CHANGED');}
 const consumer=read(path.join(childRoot,'consumer-result.json'));assert.equal(consumer.passed,true);assert.deepEqual(consumer.cases.map(c=>c.id),TS_IDS);assert.equal(consumer.productionHostExecuted,true);assert.equal(consumer.productionRelayExecuted,true);assert.equal(consumer.productionClientExecuted,true);
 for(const c of consumer.cases){assert.deepEqual(value.cases.find(r=>r.id===c.id).measurements,c.measurements);assert.equal(c.passed,true);}
 return [original.raw,original.result,original.sourcePins,pin(publicationPort.path),...(original.deferredRaw?[original.deferredRaw]:[]),...generatedManagedEvidence,...generatedCommittedEvidence,current.raw,pin(path.join(childRoot,'consumer-result.json'))];
}
function history(core){
 const base=path.join(core,'Evidence/DeckyParentMigration-20261023/a1-2547/history'),files=[['result.json','2a7a3f284df641659b691f84600f31335d77947937d827253ac061013dea59a7'],['native-result.json','2850ad18914927f98744ea0c0a31ac90d8a11577e09b093ebbbdeaf7abd22bd1'],['consumer-result.json','ea76797d7142bde1e05dd0422113af3bde1bfec0e939983b37c2e6ea01ca8859']];
 const rows=files.map(([name,digest])=>{const row=pin(path.join(base,name));assert.equal(row.sha256,digest,'HISTORICAL_FAIL_IDENTITY_CHANGED');return row;});const value=read(rows[0].path);coverageMap(value,[]);return {rows,value};
}
export async function runParent({repoRoot=path.resolve(import.meta.dirname,'../../../..'),evidenceDir,baselineResult,baselineProcess,baselineProcessSha256,collectAfterFailure=false,onlyStage}={}){
 assert.equal(typeof collectAfterFailure,'boolean','PARENT_COLLECTION_MODE');
 const startedAt=Date.now(),deadline=deckyParentDeadline(startedAt,process.env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS);
 assert(Date.now()<deadline,'PARENT_DEADLINE_EXHAUSTED');
 const repo=fs.realpathSync(repoRoot),core=path.resolve(simulationCorePath("")),out=path.resolve(evidenceDir??'');
 if(onlyStage!==undefined){
  assert.equal(onlyStage,CANCELLATION_STAGE,'UNKNOWN_PARENT_DIAGNOSTIC_STAGE');
  assert(!collectAfterFailure&&baselineResult===undefined&&baselineProcess===undefined&&baselineProcessSha256===undefined,'PARENT_DIAGNOSTIC_CONFLICT');
  assert(fs.existsSync(path.join(core,'.ymcc-local-check-core.json')),'PARENT_DIAGNOSTIC_REQUIRES_LOCAL_FROZEN_CORE');
  assert(within(path.join(core,'Evidence/DeckyParentDiagnostic'),out),'PARENT_DIAGNOSTIC_EVIDENCE_ROOT_REQUIRED');
 }
 assert(evidenceDir&&within(path.join(core,'Evidence'),out),'CORE_EVIDENCE_REQUIRED');assert(!fs.existsSync(out),'FRESH_EVIDENCE_REQUIRED');fs.mkdirSync(out,{recursive:true});assert.equal(key(fs.realpathSync(out)),key(out),'EVIDENCE_REPARSE');
 const workBase=path.join(core,'Workspace/DeckyParentGlobal-20261023');fs.mkdirSync(workBase,{recursive:true});const work=path.join(workBase,crypto.randomUUID().slice(0,6));fs.mkdirSync(work);assert.equal(key(fs.realpathSync(work)),key(work),'WORKSPACE_REPARSE');
 // The sealed child admits only its existing dedicated core prefixes.
 const childEvidence=path.join(core,'Evidence/DeckyParentMigration-20261023','pg-'+crypto.randomUUID().slice(0,6)),childWork=path.join(core,'Workspace/DeckyParentMigration-20261023','pg-'+crypto.randomUUID().slice(0,6));fs.mkdirSync(childWork,{recursive:true});
 const report={schemaVersion:1,id:PARENT_ID,passed:false,status:'INCOMPLETE',softwareAcceptance:false,fullPersistentAcceptance:false,fullProductAcceptance:false,physicalSleepPerformed:false,officialLoaderExecuted:false,installedApplicationsStarted:false,hardwareWrites:0,startedAt:new Date(startedAt).toISOString(),work,childEvidence,childWork,cases:[],processes:[],rawEvidence:[],sourceInputs:[],sourceHashes:{},toolArtifacts:[],missingEvidence:[],lifecycleContract,lifecycleEvidence:{schemaVersion:1,contractFingerprint:lifecycleContractFingerprint(lifecycleContract),features:[{id:'plugins.decky',observations:[]}]},budgets:BUDGETS,oldFailuresRetained:true,overallDeadlineMs:deadline,executionControl:{mode:collectAfterFailure?'collect-after-failure':'stop-on-required-failure',stopped:null,remainingStages:null}};
 let declaration,rows=[],frozenMap=new Map(),sourcePins=new Map(),toolPins=new Map(),old;let initialNative=null,initialBaseline=null,initialBaselineOut=null,rawOwnerTicks=null,initialBaselineWindowFailure=null;
 const legacyInvocation={id:crypto.randomUUID(),pid:process.pid,startedAt:report.startedAt,evidenceRoot:out,repo};
  const stageTimingFile=path.join(out,'stage-timing.jsonl');
 report.stageTiming={path:'stage-timing.jsonl',scope:'Diagnostic only; launch-requested does not prove a live child or successful execution'};
 const traceStage=(id,event,details={})=>{
  try{fs.appendFileSync(stageTimingFile,JSON.stringify({schemaVersion:1,id,event,at:new Date().toISOString(),parentElapsedMs:Date.now()-startedAt,...details})+'\n');}
  catch(error){report.stageTiming.writeErrors=(report.stageTiming.writeErrors??0)+1;report.stageTiming.lastError=String(error?.message??error);}
 };
 const checkpoint=()=>save(path.join(out,'result.json'),report);
 const add=(id,passed,extra={})=>{const row={id,name:id,passed,...extra};report.cases.push(row);checkpoint();return row;};
 // Observation only: preserve execution even when private runtime inputs cannot qualify for sharing.
 const observeJsInputs=(id,program,args,cwd,env)=>{
  if(!JS_REGRESSIONS.some(name=>id==='original.'+name))return null;
  const names=['SystemRoot','ComSpec','PATH','PSModulePath','NODE_OPTIONS','NODE_PATH','ESBUILD_BINARY_PATH','ESBUILD_WORKER_THREADS','YMCC_MIRROR_CLIENT_SOURCE_OVERRIDE','YMCC_FAN_MIRROR_HOST_SOURCE_OVERRIDE','YMCC_DECKY_ARTIFACT_ROOT','YEMAN_WORKSPACE_ROOT','YMCC_SIM_RAW_PROGRAM_PWSH'];
  const folded=new Map(Object.entries(env).map(([name,value])=>[name.toUpperCase(),value]));
  const environment=Object.fromEntries(names.map(name=>[name,folded.has(name.toUpperCase())?folded.get(name.toUpperCase()):null]));
  const observe=(file)=>{try{const actual=pin(file),rel=slash(path.relative(repo,file)),bound=sourcePins.get(rel)??toolPins.get(key(file))?.sha256;return {...actual,parentSourceOrToolBound:bound===actual.sha256};}catch(error){return {path:path.resolve(file),errorCode:error.code??'INPUT_OBSERVATION_FAILED',parentSourceOrToolBound:false};}};
  const overrides=['YMCC_MIRROR_CLIENT_SOURCE_OVERRIDE','YMCC_FAN_MIRROR_HOST_SOURCE_OVERRIDE','ESBUILD_BINARY_PATH'].flatMap(name=>typeof environment[name]==='string'&&environment[name]!==''?[{name,...observe(path.resolve(cwd,environment[name]))}]:[]);
  return {schemaVersion:1,meaning:'Finite current JS producer input observations; never a shared-reference grant',environment,program:observe(program),entry:observe(args[0]),overrides,nodeOptionsPreloadClosureEstablished:environment.NODE_OPTIONS===null||environment.NODE_OPTIONS==='',nodePathResolutionClosureEstablished:environment.NODE_PATH===null||environment.NODE_PATH==='',actualSharedReferenceQualified:false};
 };
 function exec(id,program,args,budget,{cwd=work,env=process.env,boundSourceInputs}={}){
  assert(toolPins.has(key(program))||within(work,program),'UNDECLARED_EXECUTABLE');
  const nativeObservationField=['build.original-native-health','original.native-health'].includes(id)?'nativeHealthInputs':['build.original-native-runtime','original.native-runtime'].includes(id)?'nativeRuntimeInputs':null;
  const {begin,allocation,observed:{jsBefore,nativeBefore},child}=dispatchDeckyStage({startedAt,deadline,budget},()=>{
   const jsBefore=observeJsInputs(id,program,args,cwd,env);
   const nativeBefore=nativeObservationField?nativeHealthEnvironment(env):null;
   traceStage(id,'launch-requested',{program,arguments:args,cwd,originalBudgetMs:budget,pid:null,liveProcessProof:false});
   return {jsBefore,nativeBefore};
  },(timeout,begin)=>spawnSync(program,args,{cwd,env:id===CANCELLATION_V1||id===CANCELLATION_STAGE?{...env,YMCC_SIM_CASE_DEADLINE_EPOCH_MS:String(begin+timeout)}:env,windowsHide:true,timeout,maxBuffer:16*1024*1024}));
  const stdout=path.join(out,'processes',id+'.stdout.bin'),stderr=path.join(out,'processes',id+'.stderr.bin');fs.mkdirSync(path.dirname(stdout),{recursive:true});fs.writeFileSync(stdout,child.stdout??Buffer.alloc(0));fs.writeFileSync(stderr,child.stderr??Buffer.alloc(0));
  const pinArtifact=id===CANCELLATION_V1?pinSized:pin;
  const proof={id,pid:child.pid??null,startedAt:new Date(begin).toISOString(),finishedAt:new Date().toISOString(),program:pinArtifact(program),arguments:args,cwd,originalBudgetMs:budget,timeoutMs:allocation.timeoutMs,parentRemainingBeforeMs:allocation.parentRemainingMs,budgetClipped:allocation.clipped,elapsedMs:Date.now()-begin,exitCode:child.status,signal:child.signal,error:child.error?.message??null,timedOut:child.error?.code==='ETIMEDOUT',outputTruncated:child.error?.code==='ENOBUFS',stdout:pinArtifact(stdout),stderr:pinArtifact(stderr),...(boundSourceInputs?{boundSourceInputs,toolArtifacts:report.toolArtifacts,baselineEnvironment:baselineEnvironment(env)}:{})};
  if(jsBefore){const after=observeJsInputs(id,program,args,cwd,env);proof.javascriptInputs={before:jsBefore,after,observedStable:JSON.stringify(jsBefore)===JSON.stringify(after),sharedReferenceQualified:false};}
  if(nativeObservationField)proof[nativeObservationField]={schemaVersion:1,before:nativeBefore,after:nativeHealthEnvironment(env)};
  traceStage(id,'returned',{pid:proof.pid,timeoutMs:proof.timeoutMs,parentRemainingBeforeMs:proof.parentRemainingBeforeMs,elapsedMs:proof.elapsedMs,exitCode:proof.exitCode,signal:proof.signal,timedOut:proof.timedOut,error:proof.error});
  save(path.join(out,'processes',id+'.json'),proof);report.processes.push(proof);checkpoint();return proof;
 }
 const guard=createRequiredStageGuard({cases:report.cases,collectAfterFailure,
  recordFailure:(id,error)=>add(id,false,{error:String(error?.stack??error)}),
  recordStop:({id,caseIds,error})=>{
   report.executionControl.stopped={stage:id,failedCaseIds:caseIds,error:String(error?.stack??error)};
   report.executionControl.remainingStages='NOT_RUN_AFTER_REQUIRED_FAILURE';report.executionControl.concurrentBaselineAlreadyStarted=!!initialBaseline;
   report.missingEvidence.push({code:'REQUIRED_STAGE_FAILED_REMAINING_NOT_RUN',stage:id,failedCaseIds:caseIds});
   traceStage(id,'required-failure-stop',{failedCaseIds:caseIds,laterUnstartedStagesStarted:false,concurrentBaselineAlreadyStarted:!!initialBaseline});checkpoint();
  }
 });
 const collectInitialProducers=(producers)=>collectInitialProducersAfterFailure(producers,proof=>{
  if(!report.processes.some(row=>row.id===proof.id)){save(path.join(out,'processes',proof.id+'.json'),proof);report.processes.push(proof);report.rawEvidence.push(proof.rawExecution.terminal);traceStage(proof.id,'cancelled-or-collected-after-required-failure',{exitCode:proof.exitCode,rawOwnedProducer:true});}
 },cleanup=>add('parent.initial-producer-cleanup',false,{error:String(cleanup?.stack??cleanup)}),report.overallDeadlineMs);
 const runCancellation=()=>guard(CANCELLATION_STAGE,()=>{
    // V1 remains an actual independently parsed diagnostic. Its same-process
    // WinHTTP library-zero failure is preserved, never relabelled as v2 PASS.
    const oldRunId='pg-'+crypto.randomUUID().slice(0,8),oldEvidence=path.join(core,'Evidence/DeckyTypedLegacyAsyncRequest-20261023',oldRunId),oldWork=path.join(core,'Workspace/DeckyTypedLegacyAsyncRequest-20261023',oldRunId);fs.mkdirSync(oldWork,{recursive:true});
    const oldProcess=exec(CANCELLATION_V1,processExec,[path.join(repo,MODULE,'typed-legacy-async-request-regression.mjs'),'--workspace-dir',oldWork,'--evidence-dir',oldEvidence],135000,{cwd:repo});
    const oldPath=path.join(oldEvidence,'result.json'),oldResultPin=pinSized(oldPath),oldProcessPin=pinSized(path.join(out,'processes',CANCELLATION_V1+'.json'));
    const oldValue=read(oldPath),oldVerified=validateTypedAsyncRequestParentReceipt(oldValue,{repo,evidenceRoot:oldEvidence,workRoot:oldWork,sourcePins,toolPins,receiptPin:oldResultPin});
    naturalExit(oldProcess,oldValue.passed?0:1);report.rawEvidence.push(oldResultPin,oldValue.raw,oldValue.mapping,oldValue.compilerGraph,...oldValue.generated,...oldValue.nativeArtifacts,...oldValue.executions.flatMap(row=>[row.stdout,row.stderr]));
    report.currentTypedAsyncSameProcessV1={...oldVerified,result:oldResultPin,scope:'same-process-library-natural-zero-v1',verdictPreserved:true,usedForOwnedSubtreeAcceptance:false,process:oldProcessPin};checkpoint();
    assert.equal(oldVerified.summary.typedFailed,0,'V1_ORIGINAL_TYPED_CALLBACK_FAILURE');
    assert.equal(oldVerified.legacy.status,'PASS','V1_ORIGINAL_LEGACY_FAILURE');
    assert(oldVerified.missingPredicates.every(row=>row.rowId==='parent'&&['WinHTTP calibrationPassed','strictParentHandlesEqual'].includes(row.predicate)),'V1_UNRELATED_MISSING_PREDICATE');
     const legacyContext={invocation:legacyInvocation,v1:{result:oldResultPin,process:oldProcessPin,evidenceRoot:oldEvidence,workRoot:oldWork}};
     const legacyFile=path.join(out,'LEGACY-CANCEL-SHARED.json');assert(!fs.existsSync(legacyFile),'FRESH_LEGACY_REFERENCE');save(legacyFile,{schemaVersion:1,kind:'current-parent-v1-legacy-reference',context:legacyContext});
     const legacyReference={reference:pinSized(legacyFile),context:legacyContext};
     const legacyShared=validateTypedLegacySharedReference(legacyReference.reference,{repo,sourcePins,toolPins,expectedContext:legacyContext,consumerStartedAt:new Date().toISOString(),consumerWorkRoot:work});
     report.originalBindingCancel=legacyShared;report.rawEvidence.push(legacyReference.reference,legacyShared.raw,legacyShared.compilerGraph);
     add('build.original-native-binding_cancel',true,{...legacyShared,scope:'Original V1 source-built compile reference; no parent compiler execution'});
     add('original.native-binding_cancel',true,{...legacyShared,legacyRegressionOnly:true,currentTypedAcceptance:false});checkpoint();

    const runId='pg-'+crypto.randomUUID().slice(0,8),asyncEvidence=path.join(core,'Evidence/DeckyOwnedAsyncControl-20261023',runId),asyncWork=path.join(core,'Workspace/DeckyOwnedAsyncControl-20261023',runId);fs.mkdirSync(asyncWork,{recursive:true});
    const process=exec('current.typed-async-cancellation-regression',processExec,[path.join(repo,MODULE,'typed-owned-async-request-regression.mjs'),'--workspace-dir',asyncWork,'--evidence-dir',asyncEvidence,'--legacy-cancel-reference',legacyReference.reference.path,'--legacy-cancel-reference-sha256',legacyReference.reference.sha256,'--legacy-parent-invocation',legacyInvocation.id],135000,{cwd:repo});
    const resultPath=path.join(asyncEvidence,'result.json');if(fs.existsSync(resultPath)){const failed=read(resultPath);report.rawEvidence.push(pin(resultPath));if(failed.raw)report.rawEvidence.push(failed.raw);}
    const value=read(resultPath),verified=validateOwnedAsyncRequestParentReceipt(value,{repo,evidenceRoot:asyncEvidence,workRoot:asyncWork,sourcePins,toolPins,receiptPin:pin(resultPath),legacyReference});
    report.rawEvidence.push(value.mapping,value.compilerGraph,...value.generated,...value.nativeArtifacts,...value.controls.map(row=>row.raw),...value.executions.flatMap(row=>[row.stdout,row.stderr]));
    report.currentTypedAsync={...verified,result:pin(resultPath),process:pin(path.join(out,'processes/current.typed-async-cancellation-regression.json')),contract:pin(path.join(repo,MODULE,'typed-owned-async-contract.json'))};checkpoint();
    assert.equal(verified.allowAcceptance,true,'CURRENT_TYPED_OWNED_ASYNC_REQUEST_FAILED:'+JSON.stringify(verified.missingPredicates));
    naturalExit(process,0);add('current.typed-async-cancellation-regression',true,report.currentTypedAsync);return verified;
 });
 if(onlyStage)report.directedDiagnostic={stage:onlyStage,acceptanceEligible:false,otherStages:'NOT_RUN'};
 try{
  const sourceStarted=Date.now();traceStage('setup.source-declaration-and-freeze','begin');
  declaration=parentDeclaration(repo);const evidenceInputs=parentRunEvidenceInputs(declaration,onlyStage);rows=freeze(repo,evidenceInputs,path.join(work,'src'));report.sourceInputs=rows.map(({path,sha256})=>({path,sha256}));report.sourceHashes=Object.fromEntries(report.sourceInputs.map(r=>[r.path,r.sha256]));sourcePins=sourceMap(report.sourceInputs);
  traceStage('setup.source-declaration-and-freeze','returned',{elapsedMs:Date.now()-sourceStarted,sourceCount:rows.length});
  const toolStarted=Date.now();traceStage('setup.tool-identity','begin');
  for(const row of rows)frozenMap.set(key(row.frozen.path),row.frozen);report.toolArtifacts=declaration.artifactInputs.map(pin);toolPins=new Map(report.toolArtifacts.map(r=>[key(r.path),r]));
  traceStage('setup.tool-identity','returned',{elapsedMs:Date.now()-toolStarted,toolCount:report.toolArtifacts.length});
  assert(sourcePins.has('decky-plugin/vendor/decky-loader.lock.json'),'VENDOR_LOCK_MUST_BE_BOUND_BEFORE_EXECUTION');save(path.join(out,'SOURCE-PINS.json'),rows);save(path.join(out,'TOOL-PINS.json'),report.toolArtifacts);save(path.join(out,'ADAPTER-HANDOFF.json'),declaration);
  old=history(core);save(path.join(out,'HISTORY.json'),{status:'HISTORICAL_FAIL_PRESERVED',files:old.rows,oldSummary:old.value.summary,oldNativeSourceHashes:old.value.sourceHashes});
  if(onlyStage){
   await runCancellation();
  }else{
  let reusedBaseline=null;
  if(baselineResult)reusedBaseline=await guard('preflight.original-update-recovery-reference',()=>{
   assert(baselineProcess&&digest(baselineProcessSha256),'BASELINE_REUSE_PROCESS_AND_SHA_REQUIRED');
   assert.equal(hash(baselineProcess),baselineProcessSha256,'BASELINE_PROCESS_PROOF_CHANGED');
   const proof=read(baselineProcess),rawPath=path.resolve(baselineResult),value=read(rawPath);
   assert.deepEqual(proof.originalResult,pin(rawPath),'BASELINE_RESULT_NOT_BOUND_TO_PROCESS');
   for(const p of [proof.program,proof.stdout,proof.stderr])verifyFile(p);
   exactTools(proof.toolArtifacts,toolPins);
   assert.equal(key(proof.program.path),key(processExec));
   assert.equal(key(proof.arguments[0]),key(path.join(repo,'tools/ymcc_sim/global/decky-update-recovery/run.mjs')));
   assert.equal(key(proof.cwd),key(repo));
   validateBaselineReceipt(value,proof,sourcePins,declaration.baselineRequiredSources);
   return {proof,rawPath,value};
  },{mandatory:true});
  function persistRaw(proof,boundSourceInputs){
   if(report.processes.some(row=>row.id===proof.id))return proof;
   if(boundSourceInputs){proof.boundSourceInputs=boundSourceInputs;proof.toolArtifacts=report.toolArtifacts;proof.baselineEnvironment=baselineEnvironment(process.env);}
   save(path.join(out,'processes',proof.id+'.json'),proof);report.processes.push(proof);
   traceStage(proof.id,'returned',{pid:proof.pid,elapsedMs:proof.elapsedMs,exitCode:proof.exitCode,timedOut:proof.timedOut,error:proof.error,rawOwnedProducer:true});checkpoint();return proof;
  }
  const runOriginalJs=name=>guard('original.'+name,()=>{
   const artifact=path.join(work,name),env={...process.env,YMCC_DECKY_ARTIFACT_ROOT:artifact};const p=exec('original.'+name,processExec,originalJsRegressionArgs(repo,name,artifact),60000,{cwd:repo,env});naturalExit(p,0);
   let proof;if(name===HOST_JS_REGRESSION)proof=parseOriginalHostProof(fs.readFileSync(p.stdout.path,'utf8'));else{const file={decky_loader_official_selftest:'OFFICIAL-LOADER-CONSUMER.json',decky_sidebar_safety_selftest:'SAFETY-NOTIFICATION.json',decky_sidebar_client_selftest:'validation/MIRROR-CLIENT-SELFTEST.json',decky_sidebar_hang_recovery_selftest:'validation/MIRROR-HANG-RECOVERY.json',decky_sidebar_stability_matrix_selftest:'validation/DECKY-STABILITY-MATRIX.json'}[name];const actual=path.join(artifact,file);assert(fs.existsSync(actual),'ORIGINAL_JS_RESULT_MISSING:'+name);proof=read(actual);report.rawEvidence.push(pin(actual));}
   assert(proof.passed===true||proof.status==='passed'||(name==='decky_sidebar_client_selftest'&&proof.productionClientSource===true),'ORIGINAL_JS_NOT_PASS');const results=proof.results??(Array.isArray(proof.cases)?proof.cases:null);assert(Array.isArray(results)&&results.length>0,'ORIGINAL_JS_CASES_REQUIRED');assert(results.every(r=>r.passed!==false&&r.status!=='failed'),'ORIGINAL_JS_RAW_CASE_FAILED');add(p.id,true,{originalCases:results.length,process:pin(path.join(out,'processes',p.id+'.json'))});
  });
  // The full Host VM regression owns its own inputs; no native or baseline output is required.
  await runOriginalJs(HOST_JS_REGRESSION);
  const stopInitialBaseline=(early)=>guard('original.plugins.decky-update-recovery',()=>{
    if(early.proof){
     const rawPath=path.join(initialBaselineOut,'result.json');
     if(fs.existsSync(rawPath))early.proof.originalResult=pin(rawPath);
     persistRaw(early.proof,report.sourceInputs);
     report.rawEvidence.push(...[early.proof.rawExecution?.terminal,early.proof.rawExecution?.request,early.proof.originalResult].filter(Boolean));
    }
    throw early.cause;
  });
  if(!baselineResult&&declaration.rawProgramLauncher){
   // Resolve one real pinned tool, never a shell alias or inferred business PID.
   const actualPowerShell=declaration.rawProgramLauncher.program;
   assert(actualPowerShell&&toolPins.has(key(actualPowerShell)),'RAW_POWERSHELL_NOT_PREBOUND');
   const owner=spawnSync(actualPowerShell,['-NoLogo','-NoProfile','-NonInteractive','-Command','([Diagnostics.Process]::GetProcessById('+process.pid+')).StartTime.ToUniversalTime().Ticks.ToString()'],{cwd:repo,encoding:'utf8',windowsHide:true,timeout:Math.min(5000,allocateBudget(startedAt,Date.now(),5000,deadline).timeoutMs)});
   assert.equal(owner.status,0,'RAW_OWNER_BIRTH_QUERY_FAILED');rawOwnerTicks=owner.stdout.trim();assert(/^\d{17,20}$/.test(rawOwnerTicks),'RAW_OWNER_BIRTH_INVALID');
   const baseRoot=path.join(core,'Evidence/DB','b-'+crypto.randomUUID().slice(0,8));assert(!fs.existsSync(baseRoot),'FRESH_BASELINE_ROOT_REQUIRED');fs.mkdirSync(baseRoot,{recursive:true});initialBaselineOut=path.join(baseRoot,'decky-update-recovery');
   const rawSources=report.sourceInputs.map(row=>({path:path.join(repo,row.path),sha256:row.sha256}));
   const selectedCompiler=selectedNativeTools().native.compiler,telemetryPath=path.join(path.dirname(selectedCompiler),'vctip.exe'),telemetryPin=toolPins.get(key(telemetryPath));assert(telemetryPin,'RAW_COMPILER_TELEMETRY_NOT_DECLARED');const toolCleanupPolicy={kind:'MSVC_VCTIP_AFTER_ROOT_EXIT',maximumProcesses:1,program:telemetryPin};
   let initialBaselineDeadline;
   const launch=(id,argv,budget)=>{const allocatedAtEpochMs=Date.now(),allocation=allocateBudget(startedAt,allocatedAtEpochMs,budget,deadline),directory=path.join(out,'processes','raw-'+id),deadlineEpochMs=allocatedAtEpochMs+allocation.timeoutMs;if(id==='original.plugins.decky-update-recovery'){requireSerialBaselineBudget(allocatedAtEpochMs,undefined,deadline);initialBaselineDeadline=deadlineEpochMs;}traceStage(id,'launch-requested',{program:processExec,arguments:argv,cwd:repo,timeoutMs:allocation.timeoutMs,parentRemainingBeforeMs:allocation.parentRemainingMs,rawOwnedProducer:true});const pending=startOwnedRawProducer({id,program:processExec,args:argv,cwd:repo,env:process.env,host:path.join(repo,'tools/ymcc_sim/global/host-process.ps1'),powershell:actualPowerShell,ownerStartTicks:rawOwnerTicks,directory,stdoutPath:path.join(out,'processes',id+'.stdout.bin'),stderrPath:path.join(out,'processes',id+'.stderr.bin'),deadlineEpochMs,allocatedAtEpochMs,parentStartedAtEpochMs:startedAt,parentBudgetMs:deadline-startedAt,sourceInputs:rawSources,toolArtifacts:report.toolArtifacts,originalBudgetMs:budget,parentRemainingBeforeMs:allocation.parentRemainingMs,toolCleanupPolicy});return id==='current.native.entry'?boundInitialProducerWait(pending,deadlineEpochMs,id):pending;};
   initialBaseline=launch('original.plugins.decky-update-recovery',[path.join(repo,'tools/ymcc_sim/global/decky-update-recovery/run.mjs'),'--evidence-dir',initialBaselineOut],BUDGETS.baseline);
   const packageWindowStarted=Date.now(), packageRelease=await waitForInitialPackageWindow(initialBaseline,initialBaselineOut,initialBaselineDeadline);
   const baselineOutcome=packageRelease.outcome;
   if(packageRelease.releasedBy==='baseline-package-window-expired')initialBaselineWindowFailure=baselineOutcome.cause;
   if(!baselineOutcome)initialBaseline=boundInitialProducerWait(initialBaseline,initialBaselineDeadline,'original.plugins.decky-update-recovery');
   report.initialProducerOverlap={mode:'two-owned-raw-producers-after-resource-window',nativeFirstValidation:true,baselineProducerCount:1,
    release:packageRelease.releasedBy,waitElapsedMs:Date.now()-packageWindowStarted,packageProcess:packageRelease.process??null,
    packageResult:packageRelease.result??null,resourceProcesses:packageRelease.resources??[],nativeStarted:false,physicalOrFullReleaseAcceptance:false};
   if(baselineOutcome&&!collectAfterFailure){
    let failure=baselineOutcome.rejected?baselineOutcome:null;
    if(!failure){try{naturalExit(baselineOutcome.proof,0);}catch(cause){failure={proof:baselineOutcome.proof,cause};}}
    if(failure)await stopInitialBaseline(failure);
   }
   initialNative=launch('current.native.entry',[path.join(repo,MODULE,'current-parent-native.mjs'),'--evidence-dir',childEvidence,'--workspace-dir',childWork],BUDGETS.current);
   report.initialProducerOverlap.nativeStarted=true;
  }
  if(initialNative&&initialBaseline&&!collectAfterFailure){
   const early=await raceInitialProducerFailure(initialNative,initialBaseline);
   if(early)await stopInitialBaseline(early);
  }
  const current=await guard('current.native.entry',async()=>{
   const process=initialNative?persistRaw(await initialNative.wait()):exec('current.native.entry',processExec,[path.join(repo,MODULE,'current-parent-native.mjs'),'--evidence-dir',childEvidence,'--workspace-dir',childWork],BUDGETS.current,{cwd:repo});
   const rawPath=path.join(childEvidence,'result.json');assert(fs.existsSync(rawPath),'CURRENT_NATIVE_RESULT_MISSING');report.rawEvidence.push(pin(rawPath));const value=validateCurrentEnvelope(read(rawPath),process);report.rawEvidence.push(...verifyCurrentDisk(value,sourcePins,currentChildToolPins(declaration,toolPins),childEvidence,childWork,repo));
   const aggregate=aggregateSeven(value,{requireCompoundRecovery:true});add('current.native.entry',true,{exitCode:2,scope:'Exact original 25/7 INCOMPLETE child, not accepted parent',raw:pin(rawPath)});report.cases.push(...value.cases);report.cases.push(...aggregate.cases);report.lifecycleEvidence.features[0].observations=aggregate.observations;return value;
  });
  await guard('original.plugins.decky-update-recovery',async()=>{
   if(initialBaselineWindowFailure)throw initialBaselineWindowFailure;
   if(!reusedBaseline&&!initialBaseline)requireSerialBaselineBudget(Date.now(),undefined,report.overallDeadlineMs);
   let value,process,rawPath;
   if(reusedBaseline){
    ({proof:process,rawPath,value}=reusedBaseline);
    assert.equal(hash(baselineProcess),baselineProcessSha256,'BASELINE_PROCESS_PROOF_CHANGED');
    assert.deepEqual(process.originalResult,pin(rawPath),'BASELINE_RESULT_NOT_BOUND_TO_PROCESS');
    for(const p of [process.program,process.stdout,process.stderr])verifyFile(p);
   }
   else if(initialBaseline){process=persistRaw(await initialBaseline.wait(),report.sourceInputs);rawPath=path.join(initialBaselineOut,'result.json');assert(fs.existsSync(rawPath),process.timedOut?'BASELINE_PROCESS_TIMEOUT':'BASELINE_RESULT_MISSING');value=read(rawPath);process.originalResult=pin(rawPath);save(path.join(out,'processes',process.id+'.json'),process);}
   else{const baselineRoot=path.join(core,'Evidence/DB','b-'+crypto.randomUUID().slice(0,8));assert(!fs.existsSync(baselineRoot),'FRESH_BASELINE_ROOT_REQUIRED');fs.mkdirSync(baselineRoot,{recursive:true});assert.equal(key(fs.realpathSync(baselineRoot)),key(baselineRoot),'BASELINE_REPARSE');const baselineOut=path.join(baselineRoot,'decky-update-recovery');process=exec('original.plugins.decky-update-recovery',processExec,[path.join(repo,'tools/ymcc_sim/global/decky-update-recovery/run.mjs'),'--evidence-dir',baselineOut],240000,{cwd:repo,boundSourceInputs:report.sourceInputs});rawPath=path.join(baselineOut,'result.json');assert(fs.existsSync(rawPath),process.timedOut?'BASELINE_PROCESS_TIMEOUT':'BASELINE_RESULT_MISSING');value=read(rawPath);process.originalResult=pin(rawPath);save(path.join(out,'processes',process.id+'.json'),process);}
   report.rawEvidence.push(pin(rawPath));validateBaselineReceipt(value,process,sourcePins,declaration.baselineRequiredSources,baselineResult?BUDGETS.parent:deadline-startedAt);report.originalUpdateRecovery={raw:pin(rawPath),process,sourceVerified:true,reused:!!baselineResult};add('original.plugins.decky-update-recovery',true,{raw:pin(rawPath),reusedBoundReceipt:!!baselineResult});
  });
  await guard('official-byte-identity',()=>{const p=exec('official-byte-identity',processExec,[path.join(repo,'tools/decky-loader-contract.mjs'),'verify'],45000,{cwd:repo});naturalExit(p,0);add(p.id,true,{rawProcess:pin(path.join(out,'processes',p.id+'.json'))});});
  for(const name of JS_REGRESSIONS)if(name!==HOST_JS_REGRESSION)await runOriginalJs(name);
  const tool=selectedNativeTools().native;
  const nativeEnv=Object.fromEntries(Object.entries(process.env).map(([k,v])=>[k.toUpperCase(),v]));Object.assign(nativeEnv,{INCLUDE:tool.include.join(';'),LIB:tool.lib.join(';'),PATH:path.dirname(tool.compiler)+';'+path.dirname(tool.linker)+';'+process.env.SystemRoot+'/System32',CL:'',_CL_:'',LINK:'',_LINK_:'',TEMP:work,TMP:work});
  for(const native of NATIVE_REGRESSIONS){
   if(native.name==='binding_cancel'){report.originalBindingCancel={status:'NOT_RUN_DEFERRED_TO_V1',executedThisRun:false,actualPassedThisRun:false,source:native.source};continue;}
   await guard('original.native-'+native.name,()=>{
   const dir=path.join(work,'n',native.name);fs.mkdirSync(dir,{recursive:true});const image=path.join(dir,'test.exe'),graph=path.join(dir,'deps.json'),source=path.join(work,'src',native.source);
   const sharedNative=['health','runtime'].includes(native.name),effectiveEnv=sharedNative?{...nativeEnv,LIBPATH:''}:nativeEnv;
   if(sharedNative)report[native.name==='health'?'nativeHealthToolchain':'nativeRuntimeToolchain']={compiler:pin(tool.compiler),linker:pin(tool.linker),include:[...tool.include],lib:[...tool.lib]};
   const compileRequest=native.name==='health'?nativeHealthCompileRequest:nativeRuntimeCompileRequest;
    const args=sharedNative?compileRequest({sourceRoot:path.join(work,'src'),outputRoot:dir,compiler:tool.compiler}).arguments:['/nologo','/std:c++20','/utf-8','/EHsc','/MT','/O2','/DNOMINMAX','/DUNICODE','/D_UNICODE','/I'+path.join(work,'src/native'),'/I'+path.join(work,'src/deps/json'),source,'/sourceDependencies',graph,'/Fo'+image+'.obj','/Fe'+image,'/link','advapi32.lib','user32.lib','userenv.lib','winhttp.lib','ws2_32.lib','bcrypt.lib','shell32.lib'];
   const built=exec('build.original-native-'+native.name,tool.compiler,args,60000,{cwd:dir,env:effectiveEnv});naturalExit(built,0);validateGraph(graph,frozenMap,toolPins);add('build.original-native-'+native.name,true,{source:native.source,legacyMacro:native.legacy,compilerGraph:pin(graph),exe:pin(image)});
   const p=exec('original.native-'+native.name,image,native.argument?[path.join(dir,native.argument)]:[],native.runMs,{cwd:dir,env:effectiveEnv});naturalExit(p,0);add(p.id,true,{legacyRegressionOnly:native.legacy,currentTypedAcceptance:!native.legacy,exe:pin(image),process:pin(path.join(out,'processes',p.id+'.json'))});
   });
  }
  const typedRuntime=await guard('current.typed-runtime-regression',()=>{
   const runId='pg-'+crypto.randomUUID().slice(0,8),runtimeEvidence=path.join(core,'Evidence/DeckyTypedLegacyRuntime-20261023',runId),runtimeWork=path.join(core,'Workspace/DeckyTypedLegacyRuntime-20261023',runId);
   fs.mkdirSync(runtimeWork,{recursive:true});
   const process=exec('current.typed-runtime-regression',processExec,[path.join(repo,MODULE,'typed-legacy-runtime-regression.mjs'),'--workspace-dir',runtimeWork,'--evidence-dir',runtimeEvidence],135000,{cwd:repo});
   naturalExit(process,0);
   const resultPath=path.join(runtimeEvidence,'result.json'),value=read(resultPath);
   const verified=validateTypedRuntimeParentReceipt(value,{repo,evidenceRoot:runtimeEvidence,workRoot:runtimeWork,sourcePins,toolPins});
   report.rawEvidence.push(pin(resultPath),value.raw,value.mapping,value.compilerGraph,...value.generated,...value.nativeArtifacts,...value.executions.flatMap(row=>[row.stdout,row.stderr]));
   report.currentTypedRuntime={...verified,result:pin(resultPath),process:pin(path.join(out,'processes/current.typed-runtime-regression.json'))};
   add('current.typed-runtime-regression',true,report.currentTypedRuntime);return verified;
  });
  const typedHealth=await guard('current.typed-health-close-regression',()=>{
   const runId='pg-'+crypto.randomUUID().slice(0,8),healthEvidence=path.join(core,'Evidence/DeckyTypedLegacyHealthClose-20261023',runId),healthWork=path.join(core,'Workspace/DeckyTypedLegacyHealthClose-20261023',runId);
   fs.mkdirSync(healthWork,{recursive:true});
   const process=exec('current.typed-health-close-regression',processExec,[path.join(repo,MODULE,'typed-legacy-health-close-regression.mjs'),'--workspace-dir',healthWork,'--evidence-dir',healthEvidence],135000,{cwd:repo});
   naturalExit(process,0);
   const resultPath=path.join(healthEvidence,'result.json'),value=read(resultPath);
   const verified=validateTypedHealthCloseParentReceipt(value,{repo,evidenceRoot:healthEvidence,workRoot:healthWork,sourcePins,toolPins});
   report.rawEvidence.push(pin(resultPath),value.raw,value.mapping,value.compilerGraph,...value.generated,...value.nativeArtifacts,...value.executions.flatMap(row=>[row.stdout,row.stderr]));
   report.currentTypedHealthClose={...verified,result:pin(resultPath),process:pin(path.join(out,'processes/current.typed-health-close-regression.json'))};
   add('current.typed-health-close-regression',true,report.currentTypedHealthClose);return verified;
  });
  await guard('current.steam-session-lease-regression',()=>{
   const evidence=path.join(work,'steam-lease');
   const process=exec('current.steam-session-lease-regression',processExec,[path.join(repo,'tools/decky_binding_steam_lease_selftest.mjs'),evidence],45000,{cwd:repo});
   naturalExit(process,0);const file=path.join(evidence,'result.json'),value=read(file);
   assert.equal(value.pass,true);assert.equal(value.nativeCases,STEAM_LEASE_CASES.length);assert.equal(value.officialLoaderExecuted,false);assert.equal(value.realSteamActions,0);assert.equal(value.installedWrites,0);
   verifySourceRows(value.sourceHashes,sourcePins);
   assert.deepEqual(value.negativeMutations.map(r=>[r.name,r.detected]),[['original-strict-pid',true],['blind-pid-bypass',true]]);
   const positiveFile=path.join(evidence,'positive/native.json'),positive=read(positiveFile);assert.equal(positive.pass,true);assert.equal(positive.cases.length,STEAM_LEASE_CASES.length);assert.deepEqual(positive.cases.map(row=>row.name),STEAM_LEASE_CASES);assert(positive.cases.every(c=>c.pass===true));assert.equal(positive.ownedChildrenAtExit.activeProcesses,0);assert.equal(positive.privateRegistryRemoved,true);
   report.rawEvidence.push(pin(file),pin(positiveFile));
   for(const row of value.negativeMutations){const negativeFile=path.join(evidence,'negative-'+row.name,'native.json'),negative=read(negativeFile);assert.equal(negative.pass,false);assert(negative.cases.some(c=>c.name===row.failure&&c.pass===false));report.rawEvidence.push(pin(negativeFile));}
   add('current.steam-session-lease-regression',true,{nativeCases:STEAM_LEASE_CASES.length,semanticNegatives:2,raw:pin(file),process:pin(path.join(out,'processes/current.steam-session-lease-regression.json'))});
  });
   const typedAsync=await runCancellation();
  report.legacyTypedMigration=legacyMigration(repo);
  if(report.currentTypedAsync&&!typedAsync){const row=report.legacyTypedMigration.find(row=>row.legacySource==='tools/decky_binding_cancel_selftest.cpp');Object.assign(row,{status:report.currentTypedAsync.status,currentTypedEvidence:report.currentTypedAsync,remaining:'Strict current AsyncRequest acceptance missing: '+JSON.stringify(report.currentTypedAsync.missingPredicates)});}
  if(typedHealth){const row=report.legacyTypedMigration.find(row=>row.legacySource==='tools/decky_sidebar_health_close_selftest.cpp');Object.assign(row,{status:typedHealth.status,remaining:null,currentTypedEvidence:report.currentTypedHealthClose});}
  if(typedAsync){const row=report.legacyTypedMigration.find(row=>row.legacySource==='tools/decky_binding_cancel_selftest.cpp');Object.assign(row,{status:typedAsync.status,remaining:null,currentTypedEvidence:report.currentTypedAsync});}
  if(typedRuntime){const row=report.legacyTypedMigration.find(row=>row.legacySource==='tools/decky_sidebar_runtime_selftest.cpp');Object.assign(row,{status:typedRuntime.status,remaining:null,currentTypedEvidence:report.currentTypedRuntime});}
  save(path.join(out,'LEGACY-TYPED-MIGRATION.json'),report.legacyTypedMigration);
  report.missingEvidence.push(...report.legacyTypedMigration.filter(row=>row.remaining!==null).map(row=>({code:'LEGACY_COMPLETE_INVARIANTS_REQUIRE_TYPED_MIGRATION',source:row.legacySource,remaining:row.remaining,currentCounterparts:row.currentExecutableCounterparts})));
  report.selected25Accepted=current!==null;
  }
 }catch(error){
  await collectInitialProducers([initialNative,initialBaseline]);
  initialBaseline=null;
  if(!report.executionControl.stopped)add('parent.preflight-or-execution',false,{error:String(error?.stack??error)});
 }
 if(initialBaselineWindowFailure&&initialBaseline)await collectInitialProducers([null,initialBaseline]);

 // A required failure leaves later original regressions unexecuted, while metadata still
 // records their unchanged source and the actual attempts made before the stop.
 if(!onlyStage&&report.executionControl.stopped&&!report.legacyTypedMigration){
  try{
   report.legacyTypedMigration=legacyMigration(repo).map(row=>{
    const original=NATIVE_REGRESSIONS.find(item=>item.source===row.legacySource);
    const attempted=report.processes.some(process=>process.id==='original.native-'+original.name);
    return {...row,originalRegressionWillExecuteUnchanged:false,
     executionThisRun:original.name==='binding_cancel'&&report.originalBindingCancel?.status==='SHARED_REFERENCE'?'SHARED_REFERENCE':attempted?'ATTEMPTED_SEE_PROCESS_RECEIPT':'NOT_RUN_AFTER_REQUIRED_FAILURE'};
   });
   save(path.join(out,'LEGACY-TYPED-MIGRATION.json'),report.legacyTypedMigration);
  }catch(error){add('parent.partial-metadata',false,{error:String(error?.stack??error)});}
 }
 const currentHash=file=>{try{return hash(file);}catch{return null;}};
 report.sourceChanges=rows.filter(row=>currentHash(path.join(repo,row.path))!==row.sha256||currentHash(row.frozen.path)!==row.sha256).map(row=>row.path);
 report.toolChanges=report.toolArtifacts.filter(row=>currentHash(row.path)!==row.sha256).map(row=>row.path);report.sourceUnchanged=report.sourceChanges.length===0;report.toolsUnchanged=report.toolChanges.length===0;
 if(!report.sourceUnchanged||!report.toolsUnchanged)add('parent.identity-changed',false,{sources:report.sourceChanges,tools:report.toolChanges});
 report.rawEvidenceChanges=report.rawEvidence.filter(row=>currentHash(row.path)!==row.sha256);if(report.rawEvidenceChanges.length)add('parent.raw-evidence-changed',false,{changes:report.rawEvidenceChanges});
 if(Date.now()>=deadline)add('parent.deadline',false,{elapsedMs:Date.now()-startedAt});
 if(old&&!onlyStage)save(path.join(out,'REGRESSION-COVERAGE.json'),{historical47:47,current:coverageMap(old.value,report.cases),fullUpdaterBudget:240000,oldFailsNotPromoted:true});
 save(path.join(out,'RAW-EVIDENCE.json'),{files:report.rawEvidence,processes:report.processes.map(p=>pin(path.join(out,'processes',p.id+'.json'))),childEvidence,childWork,rawVerdictsPreserved:true});
 if(onlyStage){
  const passed=report.cases.some(c=>c.id===onlyStage&&c.passed===true)&&report.cases.every(c=>c.passed===true)&&report.missingEvidence.length===0;
  report.directedDiagnostic.passed=passed;report.status=passed?'DIAGNOSTIC_PASS':'DIAGNOSTIC_FAIL';
 }else{
  try{report.metadataEvidence=verifyParentMetadata(out,report);report.metadataIntegrity=true;}catch(error){report.metadataIntegrity=false;add('parent.metadata-integrity',false,{error:String(error.stack??error)});}
  report.passed=report.cases.length>0&&report.cases.every(c=>c.passed===true)&&report.missingEvidence.length===0&&report.sourceUnchanged&&report.toolsUnchanged;
  report.status=report.cases.some(c=>c.passed!==true)?'FAIL':report.passed?'PASS':'INCOMPLETE';report.softwareAcceptance=report.passed;report.fullPersistentAcceptance=report.passed;
 }
 report.fullProductAcceptance=false;report.finishedAt=new Date().toISOString();report.elapsedMs=Date.now()-startedAt;report.summary={cases:report.cases.length,passed:report.cases.filter(c=>c.passed).length,failed:report.cases.filter(c=>c.passed!==true).map(c=>c.id),missingEvidence:report.missingEvidence};
 traceStage('parent','returned',{elapsedMs:Date.now()-startedAt,status:report.status});
 checkpoint();return report;
}
const processExec=process.execPath;
function parseParentArgs(args){
 const valueOptions=new Set(['--mode','--evidence-dir','--only-stage','--baseline-result','--baseline-process','--baseline-process-sha256']);
 const values=new Map();
 for(let i=0;i<args.length;i++){
  const option=args[i];
  assert(valueOptions.has(option)||option==='--collect-after-failure','PARENT_ARGUMENT_UNKNOWN: '+option);
  assert(!values.has(option),'PARENT_ARGUMENT_DUPLICATE: '+option);
  if(option==='--collect-after-failure'){values.set(option,true);continue;}
  const value=args[++i];
  assert(value?.trim()&&!value.startsWith('--'),'PARENT_ARGUMENT_VALUE_REQUIRED: '+option);
  values.set(option,value);
 }
 const mode=values.get('--mode'),evidenceDir=values.get('--evidence-dir'),onlyStage=values.get('--only-stage');
 const baselineResult=values.get('--baseline-result'),baselineProcess=values.get('--baseline-process'),baselineProcessSha256=values.get('--baseline-process-sha256');
 const hasBaseline=!!(baselineResult||baselineProcess||baselineProcessSha256),collectAfterFailure=values.has('--collect-after-failure');
 assert(mode==='plan'||mode==='run','EXPLICIT_MODE_PLAN_OR_RUN_REQUIRED');
 assert(evidenceDir,mode==='plan'?'PLAN_EVIDENCE_DIR_REQUIRED':'PARENT_EVIDENCE_DIR_REQUIRED');
 if(onlyStage!==undefined){
  assert(mode==='run'&&onlyStage===CANCELLATION_STAGE,'EXACT_PARENT_DIAGNOSTIC_STAGE_REQUIRED');
  assert(!hasBaseline&&!collectAfterFailure,'PARENT_DIAGNOSTIC_CONFLICT');
 }
 assert(mode!=='plan'||(!hasBaseline&&!collectAfterFailure),'PARENT_PLAN_ARGUMENT_CONFLICT');
 assert(!hasBaseline||(baselineResult&&baselineProcess&&digest(baselineProcessSha256)),'BASELINE_REUSE_PROCESS_AND_SHA_REQUIRED');
 return {mode,evidenceDir,onlyStage,baselineResult,baselineProcess,baselineProcessSha256,collectAfterFailure};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 const {mode,...options}=parseParentArgs(process.argv.slice(2));
 if(mode==='plan'){
  const output=options.evidenceDir;const repo=path.resolve(import.meta.dirname,'../../../..'),base=path.resolve(simulationCorePath("Evidence/DeckyParentGlobal-20261023"));assert(within(base,path.resolve(output)),'PLAN_CORE_SCOPE');assert(!fs.existsSync(output),'FRESH_PLAN_REQUIRED');const declaration=parentDeclaration(repo);save(path.join(output,'ADAPTER-HANDOFF.json'),declaration);save(path.join(output,'LEGACY-TYPED-MIGRATION.json'),legacyMigration(repo));save(path.join(output,'PLAN-SOURCE-PINS.json'),declaration.evidenceInputs.map(relative=>({path:relative,sha256:hash(path.join(repo,relative))})));save(path.join(output,'PLAN-TOOL-PINS.json'),declaration.artifactInputs.map(pin));console.log(JSON.stringify({status:'PLAN_ONLY_NO_BUSINESS_EXECUTION',output,sourceInputs:declaration.evidenceInputs.length,artifactInputs:declaration.artifactInputs.length,budgets:BUDGETS}));
 }else{
  const report=await runParent(options);console.log(JSON.stringify({status:report.status,summary:report.summary,fullPersistentAcceptance:report.fullPersistentAcceptance}));process.exitCode=report.status==='PASS'||report.status==='DIAGNOSTIC_PASS'?0:report.status==='INCOMPLETE'?2:1;
 }
}
