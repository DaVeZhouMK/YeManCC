import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {REPO,contract,sourceInputs,historicalArtifactRows,completionDependencyMismatches,nativeExitCaseLimitMs} from './adapter.mjs';
import {compositionHistoricalReference,readNativeExitChildReceipt,validateNativeExit,validateNativeExitChildScope} from './receipts.mjs';
import {fixedNativeExitMode} from './fixed-build-receipts.mjs';
import {readNativeExitTools,nativeExitEnvironment,nativeExitPythonFlags,nativeExitChildArgs} from './tool-profile.mjs';
import {createOwnedWorkspace} from '../controller-signal-evidence/owned-workspace.mjs';
import {runProcess} from '../runner.mjs';
const hash=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex'),read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const write=(p,v)=>fs.writeFileSync(p,JSON.stringify(v,null,2)+'\n');
const childLimitMs=240000, parentReceiptReserveMs=2000;
function claimExitOutput(out){
 out=path.resolve(out);
 fs.mkdirSync(path.dirname(out),{recursive:true});
 try{fs.mkdirSync(out);}catch(error){
  if(error.code==='EEXIST')throw Error('NATIVE_EXIT_FRESH_OUTPUT_REQUIRED',{cause:error});
  throw error;
 }
 return out;
}
export function nativeExitCaseDeadline(inherited,now=Date.now()){
 const localDeadline=now+nativeExitCaseLimitMs;
 if(inherited===undefined)return localDeadline;
 const parentDeadline=/^[1-9]\d*$/.test(inherited)?Number(inherited):NaN;
 return Number.isSafeInteger(parentDeadline)?Math.min(localDeadline,parentDeadline):NaN;
}
function nativeExitTimeLeft(deadlineEpochMs,name,now,reserveMs){
 assert(Number.isSafeInteger(deadlineEpochMs)&&deadlineEpochMs>0,'NATIVE_EXIT_PARENT_DEADLINE_INVALID');
 const remaining=deadlineEpochMs-now-reserveMs;
 assert(remaining>0,'NATIVE_EXIT_PARENT_DEADLINE_EXHAUSTED:'+name);
 return remaining;
}
export function nativeExitRouteBudget(deadlineEpochMs,name,now=Date.now()){
 return Math.min(childLimitMs,nativeExitTimeLeft(deadlineEpochMs,name,now,parentReceiptReserveMs));
}
export function nativeExitFinalReceiptBudget(deadlineEpochMs,now=Date.now()){
 return nativeExitTimeLeft(deadlineEpochMs,'final-receipt',now,0);
}
export async function executeNativeExit(out){
 const inherited=process.env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS;
 const deadlineEpochMs=nativeExitCaseDeadline(inherited);
 out=claimExitOutput(out);
 const startedAt=new Date().toISOString();
 try{nativeExitRouteBudget(deadlineEpochMs,'initial-preflight');}catch(error){
  const result={schemaVersion:2,toolEvidenceMode:fixedNativeExitMode,id:contract.id,status:'NOT_RUN_BUDGET',pass:false,error:error.message,
   fullLifecycleAcceptance:'INCOMPLETE',physicalReturnVerified:false,driverExecuted:false,processExitUsedAsCleanup:false,
   startedAt,finishedAt:new Date().toISOString(),sourceHashes:{},children:{},
   admission:{status:'NOT_RUN',stage:'initial-preflight',toolAndRuntimeAcceptance:'NOT_RUN',producerExecution:'NOT_RUN'}};
  fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  return result;
 }
 const sources={};
 let completionScope,mismatches;
 try{
  const scope=fs.readFileSync(path.join(REPO,contract.completionContract));
  const scopeSha=createHash('sha256').update(scope).digest('hex');
  for(const name of sourceInputs){
   nativeExitRouteBudget(deadlineEpochMs,'raw-source-intake');
   sources[name]=name===contract.completionContract?scopeSha:hash(path.join(REPO,name));
  }
  completionScope=JSON.parse(scope.toString('utf8').replace(/^\uFEFF/,''));
  mismatches=completionDependencyMismatches(completionScope,sources);
 }catch(error){
  const status=error.message==='NATIVE_EXIT_PARENT_DEADLINE_EXHAUSTED:raw-source-intake'?'NOT_RUN_BUDGET':'FAIL';
  return rejectSourceAdmission(error.message,undefined,status);
 }
 if(mismatches.length)return rejectSourceAdmission('NATIVE_EXIT_GATE_DEPENDENCY_PRECHECK',mismatches);
 function rejectSourceAdmission(error,dependencyMismatches,status='FAIL'){
  const premature={schemaVersion:2,toolEvidenceMode:fixedNativeExitMode,id:contract.id,status,pass:false,error,
   fullLifecycleAcceptance:'INCOMPLETE',physicalReturnVerified:false,driverExecuted:false,processExitUsedAsCleanup:false,
   startedAt,finishedAt:new Date().toISOString(),sourceHashes:sources,children:{},
   admission:{status:status==='NOT_RUN_BUDGET'?'NOT_RUN':'FAIL',stage:'completion-gates-raw-dependencies',...(dependencyMismatches?{mismatches:dependencyMismatches}:{}),toolAndRuntimeAcceptance:'NOT_RUN',producerExecution:'NOT_RUN'}};
  fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(premature,null,2)+'\n',{flag:'wx'});
  return premature;
 }
 const result={schemaVersion:2,toolEvidenceMode:fixedNativeExitMode,id:contract.id,status:'RUNNING',pass:false,fullLifecycleAcceptance:'INCOMPLETE',physicalReturnVerified:false,driverExecuted:false,processExitUsedAsCleanup:false,startedAt,sourceHashes:sources,children:{},admission:{status:'RUNNING',stage:null,producerExecution:'NOT_RUN'}};
 const save=()=>write(path.join(out,'progress.json'),result);save();
 const stage=name=>{result.admission.stage=name;save();nativeExitRouteBudget(deadlineEpochMs,name);};
 try{
  nativeExitRouteBudget(deadlineEpochMs,'preflight');
  result.executionBudget={deadlineEpochMs,originalRouteLimitMs:childLimitMs,parentReceiptReserveMs};
  stage('historical-artifact-pins');
  const artifacts=historicalArtifactRows(REPO,completionScope);
  result.historicalArtifactPins=artifacts;
  stage('primary-tool-profile');
  const tools=readNativeExitTools(REPO);
  result.toolProfile={sha256:tools.profileSha256,files:tools.files.length,pythonFlags:nativeExitPythonFlags};
  result.toolsBefore=tools.files;
  stage('composition-archive');
  result.compositionArchive=compositionHistoricalReference(REPO);
  stage('workspace-and-environment');
  const workspace=createOwnedWorkspace({repo:REPO,output:out,primary:tools.primary,sourceHashes:sources});
  result.workspace={root:workspace.root,identity:workspace.identity};
  const ctx={repo:REPO,sources,tools,requireFixedBuild:true};
  const verify=()=>{for(const [n,h] of Object.entries(sources))assert.equal(hash(path.join(REPO,n)),h,'NATIVE_EXIT_SOURCE_DRIFT:'+n);for(const p of artifacts)assert.equal(hash(p.path),p.sha256,'NATIVE_EXIT_ARTIFACT_DRIFT:'+p.path);workspace.verify();};
  const env=nativeExitEnvironment(process.env,tools,process.execPath);
  verify();
  result.admission={status:'PASS',stage:'complete',producerExecution:'NOT_RUN'};save();
  for(const [name,c] of Object.entries(contract.routes)){
   nativeExitRouteBudget(deadlineEpochMs,name);
   const owned=workspace.allocate('native-host-exit-'+name),args=nativeExitChildArgs(REPO,c,owned.buildOutput,name==='parent'?sources['native/main.cpp']:undefined,{fixedBuild:true});
   const row={id:name,executable:tools.python,args,output:owned.buildOutput,ownedWorkspace:owned,startedAt:null,exitCode:null};result.children[name]=row;save();
   // Preparation and its checkpoint consume the same deadline as the child.
   row.effectiveTimeoutMs=nativeExitRouteBudget(deadlineEpochMs,name);
   row.startedAt=new Date().toISOString();result.admission.producerExecution='ATTEMPTED';
   const observed=await runProcess(tools.python,args,{cwd:REPO,env:{...env,TEMP:owned.temp,TMP:owned.temp},timeoutMs:row.effectiveTimeoutMs,boundTimedOutOutput:true});Object.assign(row,observed,{finishedAt:new Date().toISOString()});fs.writeFileSync(path.join(out,name+'-stdout.log'),observed.stdout??'');fs.writeFileSync(path.join(out,name+'-stderr.log'),observed.stderr??'');delete row.stdout;delete row.stderr;
   assert(observed.exitCode===0&&!observed.signal&&!observed.launchError&&!observed.timedOut&&!observed.outputTruncated,'NATIVE_EXIT_CHILD_FAILED:'+name);
   const child=readNativeExitChildReceipt(path.join(owned.buildOutput,'RESULT.json'));
   row.receipt=child.receipt;save();
   validateNativeExitChildScope(name,child.value,ctx);
   workspace.verify(owned);verify();
  }
  const after=readNativeExitTools(REPO);
  assert.equal(after.profileSha256,tools.profileSha256,'NATIVE_EXIT_TOOL_PROFILE_DRIFT');
  result.toolsAfter=after.files;
  const old=read(contract.historicalFailure.path);assert.equal(old.status,'ACTUAL_NATIVE_EXIT_PARENT_CONTRACT_FAIL_REPRODUCED');assert.equal(old.productPass,false);result.historicalFailureRetained=contract.historicalFailure;
  verify();result.sourceStable=true;result.artifactsStable=true;
  const validation=validateNativeExit({...result,status:'PASS',pass:true},ctx);
  nativeExitFinalReceiptBudget(deadlineEpochMs);
  Object.assign(result,{status:'PASS',pass:true,validation});
 }catch(error){result.status='FAIL';result.pass=false;result.error=error.message;result.stack=error.stack;if(result.admission.status==='RUNNING')result.admission.status='FAIL';}
 finally{
  result.finishedAt=new Date().toISOString();
  fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
 }
 return result;
}
export function validateInflightScenario(s,omitFence){
 const observed=s.result?.exitInflight;
 assert(observed?.completionAfterEntry===true&&observed.dispatchExecuted===false,'NATIVE_EXIT_INFLIGHT_COMPLETION_REQUIRED:'+s.name);
 const cleanup=s.result.fixtureCleanup;
 assert(cleanup?.privateHandlesClosed===true&&cleanup.childKillOrEventBackstop===false,'NATIVE_EXIT_INFLIGHT_CLEANUP_REQUIRED:'+s.name);
 assert.deepEqual([
  observed.fenceAtCompletion,observed.lateWorkAdmitted,observed.queueBeforeCompletion,
  observed.queueAfterCompletion,observed.refusals,observed.expectedOmissionRejected,
 ],omitFence?[false,true,1,2,0,true]:[true,false,0,0,1,false],'NATIVE_EXIT_INFLIGHT_FENCE_EVIDENCE:'+s.name);
 const count=s.result.assertionsPassed;
 assert(Number.isSafeInteger(count)&&count>0,'NATIVE_EXIT_INFLIGHT_ASSERTION_COUNT:'+s.name);
 return count;
}
export function validateInflightSourceIdentity(r,mainSha){
 assert(r.mainSha256===mainSha&&r.wholeMainIdentical===true&&r.sourceStable===true&&r.boundMainFragmentsStable===true,'NATIVE_EXIT_INFLIGHT_SOURCE_IDENTITY');
 assert(Array.isArray(r.inputs)&&r.inputs.length>0,'NATIVE_EXIT_INFLIGHT_SOURCE_INPUTS');
 const allowed=new Set(sourceInputs),seen=new Set();
 for(const input of r.inputs){
  const relative=path.relative(REPO,input.path).replaceAll(path.sep,'/');
  assert(allowed.has(relative)&&!seen.has(relative),'NATIVE_EXIT_INFLIGHT_UNDECLARED_INPUT:'+relative);
  seen.add(relative);
  assert.equal(hash(path.join(REPO,relative)),input.sha256,'NATIVE_EXIT_INFLIGHT_INPUT_DRIFT:'+relative);
 }
 assert(seen.has('native/main.cpp'),'NATIVE_EXIT_INFLIGHT_MAIN_INPUT_REQUIRED');
}
export function validateInflightProfiles(r,scenarios){
 assert.deepEqual(r.profiles.map(p=>p.name),['Release','Checked']);
 let executedAssertions=0;
 for(const p of r.profiles){
  assert.deepEqual(p.scenarios.map(s=>s.name),scenarios);
  assert(p.scenarios.every(s=>s.executedThisRun===true&&s.exitCode===0));
  executedAssertions+=validateInflightScenario(p.scenarios[0],false);
  executedAssertions+=validateInflightScenario(p.scenarios[1],true);
 }
 assert(Number.isSafeInteger(executedAssertions)&&r.executedAssertions===executedAssertions,'NATIVE_EXIT_INFLIGHT_ASSERTION_TOTAL');
}
export async function executeInflight(out){
 const inherited=process.env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS;
 const deadline=nativeExitCaseDeadline(inherited);
 out=claimExitOutput(out);
 try{
  assert(inherited!==undefined,'NATIVE_EXIT_INFLIGHT_REQUIRES_INHERITED_DEADLINE');
  nativeExitRouteBudget(deadline,'inflight-preflight');
 }catch(error){
  const result={status:'NOT_RUN_BUDGET',pass:false,error:error.message,fullLifecycleAcceptance:'INCOMPLETE',executedCases:0};
  fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  return result;
 }
 const result={status:'FAIL',pass:false,fullLifecycleAcceptance:'INCOMPLETE'};
 try{
  const tools=readNativeExitTools(REPO),entry='tools/input_host_native_exit_parent_selftest.py',raw=path.join(out,'native');
  const mainSha=hash(path.join(REPO,'native/main.cpp'));
  const scenarios=['exit-inflight-recovery','exit-inflight-no-fence-control'];
  const args=[...nativeExitChildArgs(REPO,{consumer:entry,arg:'--out'},raw,mainSha,{fixedBuild:true}),'--scenarios',...scenarios];
  const child=await runProcess(tools.python,args,{cwd:REPO,env:nativeExitEnvironment(process.env,tools,process.execPath),timeoutMs:nativeExitRouteBudget(deadline,'inflight'),boundTimedOutOutput:true});
  fs.writeFileSync(path.join(out,'stdout.log'),child.stdout??'',{flag:'wx'});
  fs.writeFileSync(path.join(out,'stderr.log'),child.stderr??'',{flag:'wx'});
  assert(child.exitCode===0&&!child.signal&&!child.timedOut&&!child.outputTruncated,'NATIVE_EXIT_INFLIGHT_CHILD_FAILED');
  const {value:r,receipt}=readNativeExitChildReceipt(path.join(raw,'RESULT.json'));
  assert.equal(r.status,'ACTUAL_NATIVE_EXIT_INFLIGHT_QUEUE_DIRECTED_SCOPED_PASS');
  assert.equal(r.parentStatus,'INCOMPLETE');assert.equal(r.mainSha256,mainSha);assert.equal(r.executedCases,4);
  validateInflightSourceIdentity(r,mainSha);
  validateInflightProfiles(r,scenarios);
  nativeExitFinalReceiptBudget(deadline);
  Object.assign(result,{status:'PASS',pass:true,receipt,executedCases:r.executedCases,executedAssertions:r.executedAssertions});
 }catch(error){result.error=error.message;}
 fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
 return result;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  if(process.argv[2]==='--inspect-current-evidence'){
   assert.equal(process.argv.length,4);
   const {inspectCurrentExitReferences}=await import('./current-reference.mjs');
   console.log(JSON.stringify(inspectCurrentExitReferences(process.argv[3])));
  }else if(process.argv[2]==='--inflight-only'){
   assert.equal(process.argv.length,4);const r=await executeInflight(process.argv[3]);console.log(JSON.stringify(r));if(!r.pass)process.exitCode=1;
  }else{
   assert.equal(process.argv.length,4);assert.equal(process.argv[2],'--out');const r=await executeNativeExit(process.argv[3]);console.log(JSON.stringify({status:r.status,validation:r.validation,error:r.error,fullLifecycleAcceptance:r.fullLifecycleAcceptance}));if(!r.pass)process.exitCode=1;
  }
 }catch(e){console.error(e.stack);process.exitCode=1;}
}
