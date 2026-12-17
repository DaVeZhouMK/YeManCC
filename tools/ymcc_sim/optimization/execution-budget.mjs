/** One wall budget around the original optimizer, including synchronous setup. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {fileURLToPath} from 'node:url';
import {runProcess,makeRunDirectory} from '../global/runner.mjs';
import {simulationCorePath} from '../global/release-host-environment.mjs';
import {createFixtureCaseScratch,fixturePowerShellJobEnvironment} from '../../boot_modes_fixture/harness.mjs';
export const MAX_WALL_BUDGET_MS=1_800_000;
const localCore=path.resolve('G:/YeManCC-Work/Testing/YMCC');
export function localDefaultCli(repoRoot,options){
 return process.platform==='win32'&&!options.outDir&&!options.stdoutOnly&&!options.help&&
  !process.env.YMCC_SIM_CORE_ROOT&&!process.env.YMCC_SIM_MANAGED_RUN&&
  process.env.YMCC_RELEASE_HOSTED_ENVIRONMENT!=='1'&&
  !path.relative('G:/YeManCC-Work/Mainline/YeManCC-source/YeManCC',repoRoot);
}

// Do not translate Node arguments into PowerShell switches or create a request file.
export async function dispatchLocalCli(cli,args){
 const {spawnSync}=await import('node:child_process');
 const input=JSON.stringify({schemaVersion:1,cli,args});
 if(Buffer.byteLength(input)>256*1024)throw Error('LOCAL_CLI_REQUEST_TOO_LARGE');
 const entry=path.join(localCore,'Run.ps1');
 const result=spawnSync('pwsh.exe',['-NoLogo','-NoProfile','-NonInteractive','-File',entry,'-LocalCliRequest'],{
  input,stdio:['pipe','inherit','inherit'],windowsHide:true,
  env:{...process.env,PSModuleAnalysisCachePath:'NUL',POWERSHELL_TELEMETRY_OPTOUT:'1'}
 });
 if(result.error)throw result.error;
 if(result.status===null)throw Error('LOCAL_CLI_DISPATCH_INTERRUPTED');
 return result.status;
}

async function runLocalCliRequest(request){
 const repoRoot=path.resolve(import.meta.dirname,'../../..'),coreRoot=simulationCorePath(),run=process.env.YMCC_SIM_MANAGED_RUN;
 const args=request?.args;
 if(!run||path.relative(localCore,coreRoot)||path.relative(path.join(localCore,'Evidence/Build/Sim/Runs'),path.dirname(run))||
    request?.schemaVersion!==1||!['global','optimization'].includes(request.cli)||!Array.isArray(args)||args.length>1024||
    args.some(a=>typeof a!=='string'||a.includes('\0')))throw Error('INVALID_LOCAL_CLI_REQUEST');
 const entry=path.join(repoRoot,'tools/ymcc_sim',request.cli,'cli.mjs');
 const cli=await import(request.cli==='optimization'?'./cli.mjs':'../global/cli.mjs');
 const options=request.cli==='optimization'?cli.parseOptions(args):cli.parseArgs(args);
 if(options.help||options.stdoutOnly||options.outDir||args.includes('--out-dir'))throw Error('LOCAL_CLI_DEFAULT_OUTPUT_REQUIRED');
 const forwarded=[...args,'--out-dir',run];
 if(request.cli==='optimization'){
  if(options.mode==='plan'&&!options.bugPlan)process.env.YMCC_SIM_DISPOSABLE_PLAN='1';
  if(options.mode==='run'&&!options.bugPlan&&!options.rerun&&!options.fullAcceptance)process.env.YMCC_SIM_TRANSIENT_REFERENCES='1';
  return cli.main(forwarded);
 }
 const command={executable:process.execPath,args:[entry,...forwarded],sourceInputs:[entry],legacyGlobalDispatch:true};
 return (await runWithWallBudget(forwarded,{repoRoot,coreRoot,command,outDir:path.join(run,'budget')})).exitCode;
}
const inside=(root,file)=>{const r=path.relative(root,file);return r===''||(!path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep));};
// Publish new evidence only after the complete payload has been written and closed.
// A failed write keeps its owned pending file; an existing final is never replaced.
const writeBytes=(file,bytes)=>{
 const temporary=file+'.'+crypto.randomBytes(6).toString('hex')+'.pending';let fd,primaryError=null,stage='open-temporary';
 const readIdentity=()=>fs.lstatSync(temporary,{bigint:true,throwIfNoEntry:false});
 const changed=()=>Object.assign(new Error('Budget receipt staging file identity changed'),{code:'RECEIPT_STAGING_IDENTITY_CHANGED'});
 try{
  fd=fs.openSync(temporary,'wx');stage='identify-temporary';
  const opened=fs.fstatSync(fd,{bigint:true}),named=readIdentity();
  // Windows handle and path stats can report different device IDs.
  if(!named?.isFile()||opened.ino!==named.ino||opened.birthtimeNs!==named.birthtimeNs||
     (process.platform!=='win32'&&opened.dev!==named.dev))throw changed();
  const checkIdentity=()=>{
   const current=readIdentity();
   if(!current?.isFile()||current.dev!==named.dev||current.ino!==named.ino||current.birthtimeNs!==named.birthtimeNs)throw changed();
  };
  stage='write-temporary';fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);
  stage='close-temporary';try{fs.closeSync(fd);}finally{fd=undefined;}
  // These checks reject observed replacement; path operations are not atomic with them.
  stage='publish-final';checkIdentity();fs.linkSync(temporary,file);
  stage='remove-temporary';checkIdentity();fs.unlinkSync(temporary);
 }catch(error){primaryError=error;error.recordingFile=file;error.recordingTemporary=temporary;error.recordingStage=stage;throw error;}
 finally{if(fd!==undefined){try{fs.closeSync(fd);}catch(error){if(primaryError)primaryError.recordingCleanupError={code:error.code??error.name,message:error.message};else throw error;}}}
};
function readGuardRecordingDiagnostic(processResult){
 const prefix='YMCC_SIM_RECEIPT_WRITE_FAILED ';
 const rows=(processResult.stderr??'').split(/\r?\n/).filter(line=>line.startsWith(prefix));
 if(rows.length!==1)return null;
 try{const value=JSON.parse(rows[0].slice(prefix.length));return value?.schemaVersion===1&&value.helperPid===processResult.pid&&value.receipt&&typeof value.receipt==='object'?value:null;}catch{return null;}
}
const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
// Raw bytes, one fixed buffer, and the original monotonic deadline in both phases.
const scanSourceIdentity=(files,deadline,expected)=>{
 const started=performance.now(),pins=[],drift=[],readErrors=[],buffer=Buffer.allocUnsafe(64*1024);
 let attempted=0,completed=0,bytesRead=0,blocksRead=0,timedOut=false;
 const expired=()=>timedOut||=(performance.now()>=deadline);
 for(let index=0;index<files.length;index++){
  if(expired())break;
  const file=files[index];let fd;
  attempted++;
  try{
   fd=fs.openSync(file,'r');if(expired())break;
   const hash=crypto.createHash('sha256');
   for(;;){
    if(expired())break;
    const size=fs.readSync(fd,buffer,0,buffer.length,null);bytesRead+=size;blocksRead++;
    if(expired())break;
    if(size===0){
     const actual=hash.digest('hex');if(expired())break;
     pins.push({path:file,sha256:actual});completed++;
     if(expected&&expected[index].sha256!==actual)drift.push({...expected[index],actual});
     break;
    }
    hash.update(buffer.subarray(0,size));
   }
  }catch(error){
   if(expired())break;
   readErrors.push({path:file,code:error.code??'SOURCE_READ_FAILED'});
   // Preflight cannot admit a worker once any mandatory input is unreadable.
   if(!expected)break;
  }finally{if(fd!==undefined)fs.closeSync(fd);}
  if(expired())break;
 }
 return {pins,drift,readErrors,metadata:{requested:files.length,attempted,completed,bytesRead,blocksRead,chunkBytes:buffer.length,wallMs:performance.now()-started,timedOut,complete:!timedOut&&completed===files.length}};
};
const nonPassStatus=/^(FAIL|BLOCKED|INCOMPLETE|NOT_RUN|TIMEOUT)(?:_|$)/;
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
// Validate only the worker envelope; behavioral assertions remain with the original adapters.
const validWorker=(value,runDir)=>{
 if(!object(value)||value.schemaVersion!==1||typeof value.status!=='string'||(value.runDir!==undefined&&value.runDir!==runDir))return false;
 if(value.status==='EXPLICIT_FULL_DELEGATED')return Number.isInteger(value.exitCode);
 if(!['PASS_SELECTED_SCOPE','COMPLETE_WITH_CACHED_REFERENCES','NOT_RUN_NO_RELEASE_BUGS'].includes(value.status)&&!nonPassStatus.test(value.status))return false;
 const s=value.summary;if(!object(s)||['selected','executedThisRun','actualPassedThisRun'].some(key=>!Number.isSafeInteger(s[key])||s[key]<0)||s.actualPassedThisRun>s.executedThisRun||s.executedThisRun>s.selected)return false;
 if(value.status==='NOT_RUN_NO_RELEASE_BUGS')return value.noTestsExecuted===true&&s.selected===0&&s.executedThisRun===0&&s.actualPassedThisRun===0;
 if(value.status==='PASS_SELECTED_SCOPE')return s.selected>0&&s.actualPassedThisRun===s.selected;
 if(value.status==='COMPLETE_WITH_CACHED_REFERENCES')return Number.isSafeInteger(s.cachedReferences)&&s.cachedReferences>0&&s.executedThisRun===s.actualPassedThisRun&&s.actualPassedThisRun+s.cachedReferences===s.selected;
 return true;
};
const validPlan=(value,args)=>{
 const modeAt=args.lastIndexOf('--mode'),requestedMode=modeAt<0?'plan':args[modeAt+1];
 return requestedMode==='plan'&&object(value)&&value.schemaVersion===1&&(value.mode===undefined||value.mode==='plan')&&((value.status==='PLAN_ONLY'&&(value.executedThisRun===undefined||value.executedThisRun===0))||(value.status===undefined&&value.noTestsExecuted===true&&Array.isArray(value.tests)));
};
export function validateWallBudget(value){
 if(!Number.isSafeInteger(value)||value<1000||value>MAX_WALL_BUDGET_MS)throw Error('WALL_BUDGET_REQUIRES_1000_TO_1800000_MS');
 return value;
}
export function readBudgetWorker(file,nonce,{coreRoot,repoRoot}){
 const actual=fs.realpathSync(file);if(!inside(fs.realpathSync(coreRoot),actual))throw Error('BUDGET_CONTEXT_OUTSIDE_CORE');
 const context=read(actual);
 if(context.schemaVersion!==1||context.kind!=='ymcc-fixture-wall-budget'||context.nonce!==nonce||context.repoRoot!==repoRoot||path.dirname(actual)!==context.runDir||!Array.isArray(context.args)||context.args.some(a=>typeof a!=='string'))throw Error('BUDGET_CONTEXT_INVALID');
 validateWallBudget(context.budgetMs);
 if(!Number.isSafeInteger(context.deadlineEpochMs)||!Number.isSafeInteger(context.cleanupReserveMs)||context.cleanupReserveMs<=0||context.cleanupReserveMs>=context.budgetMs)throw Error('BUDGET_DEADLINE_INVALID');
 const remaining=Math.max(0,context.deadlineEpochMs-Date.now()-context.cleanupReserveMs),stop=performance.now()+remaining;
 return {...context,remainingMs:()=>Math.max(0,Math.floor(stop-performance.now()))};
}
export async function runWithWallBudget(args,{repoRoot,coreRoot,workerEntry,budgetMs=MAX_WALL_BUDGET_MS,powershell='pwsh.exe',outDir,command,additionalInputs=[]}={}){
 const started=performance.now();validateWallBudget(budgetMs);const deadline=started+budgetMs;
 const originalDomain=command!==undefined;
 if(originalDomain&&(!command||typeof command.executable!=='string'||!path.isAbsolute(command.executable)||!Array.isArray(command.args)||command.args.some(a=>typeof a!=='string'||a.includes('\0'))||!Array.isArray(command.sourceInputs)||command.sourceInputs.length===0))throw Error('OWNED_COMMAND_INVALID');
 const parent=path.resolve(outDir??path.join(coreRoot,'Evidence/Build/optimized'));
 const managed=process.env.YMCC_SIM_MANAGED_RUN;
 if(managed&&(!inside(managed,parent)||path.relative(path.join(coreRoot,'Evidence/Build/Sim/Runs'),path.dirname(managed))))throw Error('FIXTURE_STORAGE_OUTPUT_ESCAPE');
 if(!inside(coreRoot,parent))throw Error('OPTIMIZATION_EVIDENCE_MUST_STAY_IN_CORE');
 let cursor=parent;while(!fs.existsSync(cursor))cursor=path.dirname(cursor);
 if(!inside(fs.realpathSync(coreRoot),fs.realpathSync(cursor)))throw Error('OPTIMIZATION_EVIDENCE_ESCAPE');
 const {runDir}=makeRunDirectory(parent),cleanupReserveMs=Math.min(120000,Math.max(250,Math.floor(budgetMs/10)));
 const createdRun=managed?fs.lstatSync(runDir,{bigint:true}):null;
 const context={schemaVersion:1,kind:'ymcc-fixture-wall-budget',nonce:crypto.randomBytes(24).toString('hex'),repoRoot,runDir,args,budgetMs,cleanupReserveMs,deadlineEpochMs:Date.now()+Math.max(1,Math.floor(budgetMs-(performance.now()-started)))};
 const childDeadline=context.deadlineEpochMs-cleanupReserveMs-Math.min(1000,cleanupReserveMs);
 const caseDeadlineName='YMCC_SIM_CASE_DEADLINE_EPOCH_MS';
 if(originalDomain&&command.forwardCaseDeadline===true){
  const inherited=process.env[caseDeadlineName];
  const valid=inherited!==undefined&&/^[1-9]\d*$/.test(inherited)&&Number.isSafeInteger(Number(inherited));
  context.caseDeadlineForwarding={status:inherited===undefined?'derived':valid?'clamped':'invalid-inherited',guardBoundEpochMs:childDeadline,
   requestedEpochMs:valid?Number(inherited):null,effectiveEpochMs:inherited===undefined?childDeadline:valid?Math.min(Number(inherited),childDeadline):null};
 }
 const contextFile=path.join(runDir,'budget-context.json'),argumentsFile=path.join(runDir,'budget-arguments.json'),guardReceipt=path.join(runDir,'owned-job.json');
 const helper=path.join(repoRoot,'tools/ymcc_sim/global/host-process.ps1');
 const hosted=process.env.GITHUB_ACTIONS==='true'&&process.env.YMCC_RELEASE_HOSTED_ENVIRONMENT==='1';
 const sourceFiles=[...new Set([helper,...additionalInputs,...(originalDomain?command.sourceInputs:[workerEntry]),fileURLToPath(import.meta.url),path.join(repoRoot,'tools/ymcc_sim/global/runner.mjs'),fileURLToPath(new URL('../../boot_modes_fixture/harness.mjs',import.meta.url))])];
 if(managed)sourceFiles.push(path.join(repoRoot,'tools/ymcc_sim/optimization/fixture-storage.ps1'));
 const executable=originalDomain?command.executable:process.execPath;
 const recordingErrors=[],unpersistedRecords=[];
 const record=(file,value,phase,json=false)=>{
  const bytes=json?JSON.stringify(value)+'\n':value;
  try{writeBytes(file,bytes);return true;}
  catch(error){recordingErrors.push({file,phase,stage:error.recordingStage??null,temporary:error.recordingTemporary??null,code:error.code??error.name,message:error.message,cleanupError:error.recordingCleanupError??null});unpersistedRecords.push({file,phase,bytes});return false;}
 };
 const finishRecording=(result,processResult=null)=>{
  const originalStatus=result.status,originalExitCode=result.exitCode;
  const mark=()=>{
   if(!recordingErrors.length&&!result.guardRecordingDiagnostic)return;
   result.originalClassification={status:originalStatus,exitCode:originalExitCode};
   result.recording={status:'INCOMPLETE',errors:recordingErrors,unpersistedRecords:unpersistedRecords.map(row=>({file:row.file,phase:row.phase,utf8Bytes:Buffer.byteLength(row.bytes),sha256:crypto.createHash('sha256').update(row.bytes).digest('hex')})),durableFallbackClaimed:false};
   result.actualPassedThisRun=null;
   const businessFailure=result.workerStatus&&/^(FAIL|TIMEOUT)(?:_|$)/.test(result.workerStatus);
   const primaryProcessFailure=/^FAIL(?:_|$)/.test(originalStatus)&&Number.isInteger(result.processExitCode)&&result.processExitCode!==0&&!result.guardRecordingDiagnostic;
   if(result.status!=='TIMEOUT'&&originalStatus!=='FAIL_RESOURCE_RETURN'&&!businessFailure&&!primaryProcessFailure){result.status='INCOMPLETE_RECORDING';result.exitCode=Number.isInteger(result.processExitCode)&&result.processExitCode!==0?result.processExitCode:10;}
  };
  mark();record(path.join(runDir,'execution-budget.json'),result,'final-envelope',true);mark();
  if(result.recording)console.error('YMCC_EXECUTION_RECORDING_FAILED '+JSON.stringify({schemaVersion:1,runDir,status:result.status,exitCode:result.exitCode,processStarted:result.processStarted,processExitCode:result.processExitCode,errors:recordingErrors,guardRecordingDiagnostic:result.guardRecordingDiagnostic??null,ownedJobObservation:result.ownedJob?{jobAssigned:result.ownedJob.jobAssigned,jobDisposed:result.ownedJob.jobDisposed,childExitedBeforeReturn:result.ownedJob.childExitedBeforeReturn,activeProcessesFinal:result.ownedJob.activeProcessesFinal,zeroObservedBeforeDispose:result.ownedJob.zeroObservedBeforeDispose,cleanupError:result.ownedJob.cleanupError}:null,originalClassification:result.originalClassification}));
  return {exitCode:result.exitCode,result,...(result.recording?{unpersistedRecords,capturedOutput:processResult?{stdout:processResult.stdout??'',stderr:processResult.stderr??''}:null}:{})};
 };

 if(!record(contextFile,{...context,scope:originalDomain?'original-domain':'optimized-adapters'},'context-admission',true)||!record(argumentsFile,originalDomain?command.args:[workerEntry,'--budget-worker',contextFile,context.nonce],'arguments-admission',true)){
  const result={schemaVersion:1,status:'INCOMPLETE_RECORDING',runDir,budgetMs,cleanupReserveMs,wallMs:performance.now()-started,exitCode:10,processExitCode:null,processStarted:false,launchError:null,timedOut:false,timeoutPhase:null,ownedJob:null,ownedJobVerified:false,resourceZeroVerified:false,sourcePins:[],sourceDrift:[],sourceReadErrors:[],sourceIdentity:{status:'NOT_RUN',pre:null,post:null},sourceClosureComplete:false,workerStatus:null,workerEvidenceError:null,workerActualPassedThisRun:null,actualPassedThisRun:null,scope:originalDomain?'original-domain':'optimized-adapters',fixtureScope:'Required pre-launch evidence could not be recorded; no child started',fullProductAcceptance:false};
  return finishRecording(result);
 }
 const pre=scanSourceIdentity(sourceFiles,deadline),sourcePins=pre.pins;
 const expectedPins=originalDomain?command.expectedSourcePins:undefined;
 let admissionDrift=[];
 if(expectedPins!==undefined){
  if(!Array.isArray(expectedPins)||expectedPins.some(row=>!row||typeof row.path!=='string'||!path.isAbsolute(row.path)||!/^[a-f0-9]{64}$/.test(row.sha256)))throw Error('OWNED_COMMAND_EXPECTED_PINS_INVALID');
  const key=file=>process.platform==='win32'?path.resolve(file).toLowerCase():path.resolve(file);
  const observed=new Map(sourcePins.map(row=>[key(row.path),row.sha256]));
  admissionDrift=expectedPins.filter(row=>observed.get(key(row.path))!==row.sha256).map(row=>({path:row.path,sha256:row.sha256,actual:observed.get(key(row.path))??null}));
 }
 const timeoutPhase=pre.metadata.timedOut?'source-identity-pre':performance.now()>=deadline-cleanupReserveMs?'worker-admission':null;
 if(timeoutPhase||!pre.metadata.complete||admissionDrift.length){
  const result={schemaVersion:1,status:timeoutPhase?'TIMEOUT':'INCOMPLETE_IDENTITY_READ',runDir,budgetMs,cleanupReserveMs,wallMs:performance.now()-started,exitCode:timeoutPhase?124:10,processExitCode:null,processStarted:false,launchError:null,timedOut:timeoutPhase!==null,timeoutPhase,ownedJob:null,ownedJobVerified:false,resourceZeroVerified:false,sourcePins,sourceDrift:[],sourceReadErrors:pre.readErrors,sourceIdentity:{status:'INCOMPLETE',pre:pre.metadata,post:null},sourceClosureComplete:false,sourceIdentityScope:'Wrapper, guard, runner and explicitly supplied entry/additional inputs only; transitive worker/domain closure is not established here',workerStatus:null,workerEvidenceError:null,workerActualPassedThisRun:null,partialEvidencePreserved:true,actualPassedThisRun:null,scope:originalDomain?'original-domain':'optimized-adapters',fixtureScope:'Original selected adapters/domain only; process exit and deadline are not acceptance',fullProductAcceptance:false};
  if(!timeoutPhase&&pre.metadata.complete&&admissionDrift.length){result.status='INCOMPLETE_IDENTITY_DRIFT';result.sourceIdentity.status='DRIFT';result.sourceDrift=admissionDrift;}
  const completed=finishRecording(result);
  console.log(JSON.stringify({status:result.status,runDir,budgetMs,wallMs:result.wallMs,deadlineEnforced:false}));
  return completed;
 }
 const globalEntry=path.join(repoRoot,'tools/ymcc_sim/global/cli.mjs');
 const guardedGlobal=originalDomain&&(command.legacyGlobalDispatch===true||
  (command.args[0]&&path.relative(globalEntry,path.resolve(repoRoot,command.args[0]))===''));
 const forwarding=context.caseDeadlineForwarding;
 const scratch=managed?createFixtureCaseScratch(runDir):null;
 const launch=async()=>{
  const env=hosted?{...process.env}:fixturePowerShellJobEnvironment(scratch?.root??runDir);
  // Retention is a parent decision, not an adapter input.
  if(managed){
   delete env.YMCC_SIM_DISPOSABLE_PLAN;
   delete env.YMCC_SIM_TRANSIENT_REFERENCES;
  }
  if(guardedGlobal)env.YMCC_SIM_GLOBAL_DISPATCH_DEADLINE_MS=String(childDeadline);
  if(forwarding?.effectiveEpochMs!=null)env[caseDeadlineName]=String(forwarding.effectiveEpochMs);
  const watch=managed?['-WatchFixtureStorage']:[];
  if(managed && !originalDomain && process.env.YMCC_SIM_DISPOSABLE_PLAN==='1' &&
     args[args.lastIndexOf('--mode')+1]==='plan' && !args.includes('--bug-plan'))watch.push('-WatchPlanStorage');
  return runProcess(powershell,['-NoLogo','-NoProfile','-NonInteractive','-File',helper,'-ProgramPath',executable,'-ArgumentsPath',argumentsFile,'-DeadlineEpochMs',String(context.deadlineEpochMs),'-CleanupReserveMs',String(cleanupReserveMs),'-DeadlineReceiptPath',guardReceipt,...watch],{cwd:repoRoot,env,timeoutMs:Math.max(1,Math.floor(budgetMs-(performance.now()-started))),boundTimedOutOutput:true});
 };
 const processResult=await launch();
 record(path.join(runDir,'budget.stdout.log'),processResult.stdout??'','captured-stdout');record(path.join(runDir,'budget.stderr.log'),processResult.stderr??'','captured-stderr');
 const guardRecordingDiagnostic=readGuardRecordingDiagnostic(processResult);
 let worker=null,plan=null,guard=null,workerReadError=null;
 try{worker=read(path.join(runDir,'result.json'));}catch(error){workerReadError=error.code==='ENOENT'?'MISSING':'INVALID_JSON';}
 try{plan=read(path.join(runDir,'plan.json'));}catch{}try{guard=read(guardReceipt);}catch{}
 const workerValid=validWorker(worker,runDir),workerEvidenceError=originalDomain?null:workerReadError??(workerValid?null:'INVALID_SCHEMA');
 const ownedJobVerified=object(guard)&&guard.schemaVersion===1&&guard.jobDisposed===true&&Number.isInteger(guard.childPid)&&guard.childPid>0&&guard.exitCode===processResult.exitCode&&guard.deadlineEpochMs===context.deadlineEpochMs&&guard.cleanupReserveMs===cleanupReserveMs&&typeof guard.deadlineExpired==='boolean'&&guard.status===(guard.deadlineExpired?'TIMEOUT':guard.exitCode===0?'EXITED':'FAILED');
 const resourceZeroVerified=ownedJobVerified&&guard.resourceObservationVersion===1&&guard.jobAssigned===true&&guard.childExitedBeforeReturn===true&&guard.zeroObservedBeforeDispose===true&&guard.activeProcessesFinal===0&&Number.isInteger(guard.jobQueryCount)&&guard.jobQueryCount>0&&guard.cleanupError===null;
 const resourceNaturalZeroVerified=resourceZeroVerified&&guard.activeProcessesBeforeCleanup===0&&guard.terminationRequested===false&&guard.terminationSucceeded===false;
 if(scratch){
  try{
   if(!resourceZeroVerified)throw Error('FIXTURE_STORAGE_SCRATCH_RETAINED_JOB_ZERO_UNPROVEN');
   scratch.remove();
  }catch(error){recordingErrors.push({file:scratch.root,phase:'scratch-cleanup',message:error.message});}
 }
 const forcedReclaim=ownedJobVerified&&guard.resourceObservationVersion===1&&(guard.terminationRequested===true||guard.activeProcessesBeforeCleanup>0);
 const processTimeout=processResult.timedOut||processResult.exitCode===124||guard?.deadlineExpired===true||(!originalDomain&&workerValid&&/^TIMEOUT(?:_|$)/.test(worker.status));
 const ended=Number.isInteger(processResult.exitCode)&&!processResult.signal&&!processResult.launchError&&ownedJobVerified;
 const nonPassWorker=workerValid&&nonPassStatus.test(worker.status)&&worker.status!=='NOT_RUN_NO_RELEASE_BUGS';
 const post=scanSourceIdentity(sourceFiles,deadline,sourcePins),sourceDrift=post.drift,sourceReadErrors=post.readErrors;
 const timeout=processTimeout||post.metadata.timedOut||performance.now()>=deadline;
 const sourceIdentity={status:!post.metadata.complete?'INCOMPLETE':sourceDrift.length?'DRIFT':'MATCH',pre:pre.metadata,post:post.metadata};
 const originalStatus=processResult.exitCode===0?'ORIGINAL_DOMAIN_EXITED':processResult.exitCode===12?'ORIGINAL_DOMAIN_PLANNED':processResult.exitCode===10?'BLOCKED':'FAIL';
 let status;
 if(timeout)status='TIMEOUT';
 else if(!ended)status='FAIL';
 else if(originalDomain)status=processResult.exitCode===0&&sourceReadErrors.length?'INCOMPLETE_IDENTITY_READ':sourceDrift.length&&processResult.exitCode===0?'INCOMPLETE_IDENTITY_DRIFT':originalStatus;
 else if(processResult.exitCode!==0)status=nonPassWorker?worker.status:'FAIL';
 else if(nonPassWorker)status=worker.status;
 else if(sourceReadErrors.length)status='INCOMPLETE_IDENTITY_READ';
 else if(sourceDrift.length)status='INCOMPLETE_IDENTITY_DRIFT';
 else if(workerValid&&worker.status==='EXPLICIT_FULL_DELEGATED'&&worker.exitCode!==processResult.exitCode)status='INCOMPLETE_RESULT';
 else if(workerValid)status=worker.status;
 else status=workerReadError==='MISSING'&&validPlan(plan,args)?'PLAN_ONLY':'INCOMPLETE_RESULT';
 // A clean root exit does not make guard-enforced descendant cleanup a successful run.
 if(forcedReclaim&&processResult.exitCode===0&&['ORIGINAL_DOMAIN_EXITED','PASS_SELECTED_SCOPE','COMPLETE_WITH_CACHED_REFERENCES','EXPLICIT_FULL_DELEGATED','PLAN_ONLY','NOT_RUN_NO_RELEASE_BUGS'].includes(status))status='FAIL_RESOURCE_RETURN';
 const exitCode=timeout?124:!ended?2:processResult.exitCode!==0?processResult.exitCode:/^FAIL(?:_|$)/.test(status)?2:/^(BLOCKED|INCOMPLETE|NOT_RUN)(?:_|$)/.test(status)&&status!=='NOT_RUN_NO_RELEASE_BUGS'?10:0;
 const result={schemaVersion:1,status,runDir,budgetMs,cleanupReserveMs,wallMs:performance.now()-started,exitCode,processExitCode:processResult.exitCode,processStarted:true,launchError:processResult.launchError??null,timedOut:timeout,timeoutPhase:processTimeout?'owned-process':post.metadata.timedOut?'source-identity-post':timeout?'final-classification':null,ownedJob:guard,ownedJobVerified,sourcePins,sourceDrift,sourceReadErrors,sourceIdentity,sourceClosureComplete:false,sourceIdentityScope:'Wrapper, guard, runner and explicitly supplied entry/additional inputs only; transitive worker/domain closure is not established here',workerStatus:worker?.status??null,workerEvidenceError,workerActualPassedThisRun:originalDomain||!workerValid||!ended?null:worker.summary?.actualPassedThisRun??null,partialEvidencePreserved:true,actualPassedThisRun:originalDomain||!workerValid||!ended||timeout||!post.metadata.complete||sourceDrift.length?null:worker.summary?.actualPassedThisRun??null,scope:originalDomain?'original-domain':'optimized-adapters',fixtureScope:'Original selected adapters/domain only; process exit and deadline are not acceptance',fullProductAcceptance:false};
 if(guardRecordingDiagnostic)result.guardRecordingDiagnostic=guardRecordingDiagnostic;
 if(processResult.timeoutOutput)result.processTimeoutOutput={...processResult.timeoutOutput,pid:processResult.pid??null,signal:processResult.signal??null};
 result.resourceZeroVerified=resourceZeroVerified;
 result.resourceNaturalZeroVerified=resourceNaturalZeroVerified;
 if(forcedReclaim)result.actualPassedThisRun=null;
 result.resourceProofScope=resourceNaturalZeroVerified?'Current guard observed this owned Job naturally at activeProcesses=0; not product handles or device return.':resourceZeroVerified?'Current guard observed owned-Job zero before disposal without proof of natural exit; not product handles or device return.':'No complete current owned-Job zero observation; legacy disposal proof is not resource-return acceptance.';
 const completed=finishRecording(result,processResult);
 if(createdRun)Object.defineProperty(completed,'createdRun',{value:createdRun});
 if(processResult.stdout)process.stdout.write(processResult.stdout);if(processResult.stderr)process.stderr.write(processResult.stderr);
 console.log(JSON.stringify({status:result.status,runDir,budgetMs,wallMs:result.wallMs,deadlineEnforced:ownedJobVerified}));
 return completed;
}

/** The sole legacy dispatcher is the existing versioned simulator front door. */
export function validateLegacyRequest(request,repoRoot){
 const domains=['sleep','gamepad','full','msi','fan','global','doctor'];
 if(!request||request.schemaVersion!==1||request.kind!=='ymcc-legacy-domain-budget'||!domains.includes(request.domain)||!Array.isArray(request.arguments)||request.arguments.length<2||request.arguments.length>1024||request.arguments.some(a=>typeof a!=='string'||a.includes('\0'))||request.arguments[0]!=='-Domain'||request.arguments[1]!==request.domain)throw Error('LEGACY_BUDGET_REQUEST_INVALID');
 if(typeof request.executable!=='string'||!path.isAbsolute(request.executable)||!['pwsh.exe','powershell.exe'].includes(path.basename(request.executable).toLowerCase()))throw Error('LEGACY_BUDGET_POWERSHELL_REQUIRED');
 const entry=path.join(repoRoot,'tools/ymcc_sim/ymcc_sim.ps1');
 const legacyGlobalDispatch=request.domain==='global';
 const sourceInputs=legacyGlobalDispatch?[entry,path.join(repoRoot,'tools/ymcc_sim/domains/global/global_domain.ps1'),path.join(repoRoot,'tools/ymcc_sim/global/cli.mjs')]:[entry];
 return {entry,budgetMs:validateWallBudget(request.budgetMs),command:{executable:request.executable,args:['-NoLogo','-NoProfile','-NonInteractive','-File',entry,...request.arguments],sourceInputs,legacyGlobalDispatch}};
}
export async function runLegacyRequest(request,{repoRoot=path.resolve(import.meta.dirname,'../../..'),coreRoot=simulationCorePath()}={}){
 const selected=validateLegacyRequest(request,repoRoot);
 const outDir=process.env.YMCC_SIM_MANAGED_RUN?path.join(process.env.YMCC_SIM_MANAGED_RUN,'budget'):path.join(coreRoot,'Evidence/Build/budget-'+request.domain);
 return runWithWallBudget(request.arguments,{repoRoot,coreRoot,budgetMs:selected.budgetMs,powershell:'pwsh.exe',outDir,command:selected.command});
}
export async function readLegacyRequest(input,{timeoutMs=10000}={}){
 const chunks=[];let bytes=0,timer;
 const readInput=async()=>{
  for await(const chunk of input){
   const buffer=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);
   bytes+=buffer.length;
   if(bytes>256*1024)throw Error('LEGACY_BUDGET_REQUEST_TOO_LARGE');
   chunks.push(buffer);
  }
  return JSON.parse(Buffer.concat(chunks,bytes).toString('utf8').replace(/^\uFEFF/,''));
 };
 try{return await Promise.race([readInput(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('LEGACY_BUDGET_REQUEST_TIMEOUT')),timeoutMs);})]);}
 finally{clearTimeout(timer);input.destroy();}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 Promise.resolve().then(async()=>{
  if(process.argv.length===3&&process.argv[2]==='--local-cli-request-stdin')return runLocalCliRequest(await readLegacyRequest(process.stdin));
  if(process.argv.length!==3||process.argv[2]!=='--legacy-request-stdin')throw Error('LEGACY_BUDGET_STDIN_REQUEST_REQUIRED');
  return (await runLegacyRequest(await readLegacyRequest(process.stdin))).exitCode;
 }).then(code=>process.exitCode=code).catch(error=>{console.error('YMCC_EXECUTION_BUDGET_ERROR '+error.message);process.exitCode=3;});
}
