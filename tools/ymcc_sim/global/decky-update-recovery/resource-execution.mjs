// Existing complete resource producers; no extra test ID or reduced semantic coverage.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {spawnSync} from 'node:child_process';
import {resourceCacheTests} from '../../../decky_resource_cache_selftest.mjs';
import {resourceWorkerTests} from '../../../decky_resource_worker_selftest.mjs';
import {startOwnedRawProducer,rawProgramLauncherDeclaration} from '../decky-persistent-lifecycle/raw-owned-producer.mjs';
import {resourceFixtureEnvironment} from '../decky-persistent-lifecycle/baseline-environment.mjs';
import {getDeckyUpdateRecoveryAdapters} from './adapter.mjs';
import {selectedNativeTools} from '../release-host-environment.mjs';
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const packagePin=file=>({path:path.resolve(file),sha256:hash(file),bytes:fs.statSync(file).size});
// Baseline declarations may repeat the same input; RawProgram requires one exact pin per path.
export function resourceDeclaredSourcePins(repo,inputs){
 const result=[],seen=new Map();
 for(const row of inputs){
  if(typeof row.path!=='string'||path.isAbsolute(row.path)||row.path.split(/[\\/]/).includes('..')||!/^[a-f0-9]{64}$/.test(row.sha256))throw Error('Invalid resource source declaration');
  const file=path.resolve(repo,row.path),key=file.toLowerCase();
  if(seen.has(key)){if(seen.get(key)!==row.sha256)throw Error('Conflicting resource source declaration');continue;}
  seen.set(key,row.sha256);result.push({path:file,sha256:row.sha256});
 }
 return result;
}
// Both resources spend the original baseline's remainder, including preparation and cleanup.
export function allocateResourceBudget(deadlineEpochMs,allocatedAtEpochMs=Date.now()){
 const parentBudgetMs=240000,originalBudgetMs=240000,cleanupReserveMs=5000;
 const parentStartedAtEpochMs=deadlineEpochMs-parentBudgetMs,parentRemainingBeforeMs=deadlineEpochMs-allocatedAtEpochMs;
 if(![deadlineEpochMs,allocatedAtEpochMs,parentStartedAtEpochMs].every(value=>Number.isSafeInteger(value)&&value>0)||allocatedAtEpochMs<parentStartedAtEpochMs)throw Error('Invalid original resource execution contract');
 if(parentRemainingBeforeMs<=cleanupReserveMs)throw Error('Original baseline resource budget exhausted');
 return {allocatedAtEpochMs,parentStartedAtEpochMs,parentBudgetMs,originalBudgetMs,parentRemainingBeforeMs,allocatedBudgetMs:Math.min(originalBudgetMs,parentRemainingBeforeMs),deadlineEpochMs,cleanupReserveMs};
}
// The explicit sequential option exists for paired cost measurement of these same producers.
export async function executeBaselineResources({repo:root,out,sourceInputs:inputs,deadlineEpochMs,mode='auto',mutations=true,workerParallelCompile=false,onRelatedLaunchers}){
 if(onRelatedLaunchers!==undefined&&typeof onRelatedLaunchers!=='function')throw Error('Invalid related launcher consumer');
 if(typeof mutations!=='boolean'||!['auto','owned-sequential'].includes(mode)||!Number.isFinite(deadlineEpochMs)||deadlineEpochMs>Date.now()+240000)throw Error('Invalid original resource execution contract');
 allocateResourceBudget(deadlineEpochMs);
 const resourceStarted=performance.now(),report={resourceScheduling:{originalBaselineBudgetMs:240000,parentStartedAtEpochMs:deadlineEpochMs-240000,parentBudgetMs:240000,deadlineEpochMs,allocations:{}}},resourceOwnedProducers=[];let executionError=null;
 try{
 // Bind the original complete in-process producer to this exact baseline child.
 report.resourceExecutions={};
 const resourceLauncher=rawProgramLauncherDeclaration();
 if(workerParallelCompile&&(!resourceLauncher||!mutations))throw Error('WORKER_PARALLEL_COMPILE_REQUIRES_OWNED_FULL_RESOURCES');
 if(workerParallelCompile)report.resourceScheduling.workerParallelCompile=true;
 if(mode==='owned-sequential'&&!resourceLauncher)throw Error('Paired sequential measurement requires the same owned launcher');
 report.resourceScheduling.mode=resourceLauncher?(mode==='owned-sequential'?'owned-sequential':'owned-parallel'):'original-sequential';
 let resourceRuntime=null;
 if(resourceLauncher){
  const preparation=report.resourceScheduling.ownedPreparation={};
  const toolStart=performance.now();
  const declaration=getDeckyUpdateRecoveryAdapters(root)[0];
  if(declaration.blockedReason)throw Error(declaration.blockedReason);
  const tools=declaration.artifactInputs.map(packagePin),host=path.join(root,'tools/ymcc_sim/global/host-process.ps1');
  preparation.toolDeclarationAndPinMs=performance.now()-toolStart;
  const ownerBudget=allocateResourceBudget(deadlineEpochMs);
  const ownerStart=performance.now();
  const owner=spawnSync(resourceLauncher.program,['-NoLogo','-NoProfile','-NonInteractive','-Command','([Diagnostics.Process]::GetProcessById('+process.pid+')).StartTime.ToUniversalTime().Ticks.ToString()'],{cwd:root,encoding:'utf8',windowsHide:true,timeout:Math.min(5000,ownerBudget.allocatedBudgetMs-ownerBudget.cleanupReserveMs)});
  preparation.ownerQueryMs=performance.now()-ownerStart;
  if(owner.status!==0||!/^\d{17,20}$/.test(owner.stdout.trim()))throw Error('Resource owned producer parent identity unavailable');
  const telemetryPath=path.join(path.dirname(selectedNativeTools().native.compiler),'vctip.exe'),telemetry=tools.find(row=>path.resolve(row.path).toLowerCase()===path.resolve(telemetryPath).toLowerCase());
  if(!telemetry)throw Error('Resource compiler telemetry is not predeclared');
  resourceRuntime={tools,host,ownerStartTicks:owner.stdout.trim(),sources:resourceDeclaredSourcePins(root,inputs),toolCleanupPolicy:{kind:'MSVC_VCTIP_AFTER_ROOT_EXIT',maximumProcesses:1,program:telemetry}};
 }
 const executeOwnedResource=async(family,module,folder)=>{
  const allocation=allocateResourceBudget(deadlineEpochMs);
  report.resourceScheduling.allocations[family]=allocation;
  const producer=startOwnedRawProducer({id:'resource-'+family,program:process.execPath,args:[path.join(root,module),folder,...(mutations?[]:['--positive-only']),...(family==='worker'&&workerParallelCompile?['--parallel-compile']:[])],cwd:root,env:process.env,host:resourceRuntime.host,powershell:resourceLauncher.program,ownerStartTicks:resourceRuntime.ownerStartTicks,directory:path.join(out,'owned-resource-'+family),stdoutPath:path.join(out,'resource-'+family+'.stdout.bin'),stderrPath:path.join(out,'resource-'+family+'.stderr.bin'),...allocation,sourceInputs:resourceRuntime.sources,toolArtifacts:resourceRuntime.tools,toolCleanupPolicy:resourceRuntime.toolCleanupPolicy});
  resourceOwnedProducers.push({family,producer});
  const proof=await producer.wait(),proofFile=path.join(out,'resource-'+family+'-process.json');
  fs.writeFileSync(proofFile,JSON.stringify(proof,null,2)+'\n',{flag:'wx'});
  if(proof.error!==null||proof.exitCode!==0||proof.timedOut||proof.outputTruncated||proof.rawExecution?.collectionComplete!==true)throw Error('Owned resource '+family+' failed: '+JSON.stringify({error:proof.error,exitCode:proof.exitCode,timedOut:proof.timedOut}));
  return {value:JSON.parse(fs.readFileSync(path.join(folder,'result.json'),'utf8')),ownedProducer:{schemaVersion:1,mode:mutations?'complete-original-cli':'positive-only-cost-measurement',process:packagePin(proofFile)}};
 };
 const captureResource=async(family,module,exportName,producer)=>{
  const folder=path.join(out,'resource-'+family),moduleFile=path.join(root,module),moduleBefore=packagePin(moduleFile),environment=resourceFixtureEnvironment(),startedAt=new Date().toISOString(),timer=performance.now();
  const execution=resourceRuntime?await executeOwnedResource(family,module,folder):null;
  if(!resourceRuntime)report.resourceScheduling.allocations[family]=allocateResourceBudget(deadlineEpochMs);
  const value=execution?execution.value:await producer(root,folder,{mutations});
  const moduleAfter=packagePin(moduleFile);if(moduleAfter.sha256!==moduleBefore.sha256)throw Error('Resource producer module changed: '+family);
  if(JSON.stringify(resourceFixtureEnvironment())!==JSON.stringify(environment))throw Error('Resource producer environment changed: '+family);
  const names=['positive',...value.negativeMutations.map(row=>'negative-'+row.name)];
  const files=Object.fromEntries(Object.entries({result:'result.json',summary:'EXECUTION-SUMMARY.json',workspace:'WORKSPACE.json',freeze:'SOURCE-FREEZE.json',audit:'SOURCE-AUDIT.json',tools:'TOOL-GRAPH.json'}).map(([name,file])=>[name,packagePin(path.join(folder,file))]));
  const runs=names.map(name=>{const directory=path.join(folder,name);return {name,execution:packagePin(path.join(directory,'EXECUTION.json')),native:packagePin(path.join(directory,'native.json')),paths:packagePin(path.join(directory,'PATHS.json')),buildProcess:packagePin(path.join(directory,'build.PROCESS.json')),runProcess:packagePin(path.join(directory,'run.PROCESS.json')),dependencies:packagePin(path.join(directory,'dependencies.json'))};});
  report.resourceExecutions[family]={schemaVersion:1,family,exportName,options:{mutations},module:moduleBefore,moduleSha256After:moduleAfter.sha256,caller:{pid:process.pid,node:packagePin(process.execPath),cwd:process.cwd(),arguments:process.argv.slice(1)},environment,startedAt,finishedAt:new Date().toISOString(),elapsedMs:performance.now()-timer,files,runs,mutations:value.negativeMutations.map(row=>({name:row.name,proof:packagePin(path.join(folder,'mutation-'+row.name+'.json'))}))};
  if(execution)report.resourceExecutions[family].ownedProducer=execution.ownedProducer;
  return value;
 };
 if(resourceRuntime&&mode!=='owned-sequential'){
  const executions=await Promise.allSettled([captureResource('cache','tools/decky_resource_cache_selftest.mjs','resourceCacheTests',resourceCacheTests),captureResource('worker','tools/decky_resource_worker_selftest.mjs','resourceWorkerTests',resourceWorkerTests)]);
  const failure=executions.find(row=>row.status==='rejected');
  report.resourceScheduling={...report.resourceScheduling,mode:'owned-parallel',elapsedMs:performance.now()-resourceStarted,originalBaselineBudgetMs:240000,producerCount:2,joinedProducers:executions.length,mutations,coverageChanged:false};
  if(failure)throw failure.reason;
  [report.resourceCache,report.resourceWorker]=executions.map(row=>row.value);
 }else{
  report.resourceCache=await captureResource('cache','tools/decky_resource_cache_selftest.mjs','resourceCacheTests',resourceCacheTests);
  report.resourceWorker=await captureResource('worker','tools/decky_resource_worker_selftest.mjs','resourceWorkerTests',resourceWorkerTests);
  report.resourceScheduling={...report.resourceScheduling,mode:resourceRuntime?'owned-sequential':'original-sequential',elapsedMs:performance.now()-resourceStarted,originalBaselineBudgetMs:240000,producerCount:2,mutations,coverageChanged:false};
 }
 if(resourceRuntime&&onRelatedLaunchers){
  const launch=(id,stem,relative,outputName,resultName,options,validate,toolCleanupPolicy=null)=>{
   const module=path.join(root,relative), result=path.join(out,outputName),directory=path.join(out,'owned-'+stem);
   if(!resourceRuntime.sources.some(row=>row.path===module))throw Error('Owned producer source is not declared: '+id);
   // The child must own fresh output and retain the original positive and negative assertions.
   if(fs.existsSync(result))throw Error('Owned producer output already present: '+id);
   const allocation=allocateResourceBudget(deadlineEpochMs);
   const producer=startOwnedRawProducer({id,program:process.execPath,args:[module,...options,result],cwd:root,env:process.env,
    host:resourceRuntime.host,powershell:resourceLauncher.program,ownerStartTicks:resourceRuntime.ownerStartTicks,directory,
    stdoutPath:path.join(out,stem+'.stdout.bin'),stderrPath:path.join(out,stem+'.stderr.bin'),
    ...allocation,sourceInputs:resourceRuntime.sources,toolArtifacts:resourceRuntime.tools,toolCleanupPolicy});
   const processReceipt=path.join(out,stem+'-process.json');
   const proof=producer.wait().then(row=>{fs.writeFileSync(processReceipt,JSON.stringify(row,null,2)+'\n',{flag:'wx'});return row;});
   const verdict=proof.then(row=>{
    if(row.error!==null||row.exitCode!==0||row.timedOut||row.outputTruncated||row.rawExecution?.collectionComplete!==true)throw Error('Owned '+id+' did not pass: '+JSON.stringify({error:row.error,exitCode:row.exitCode}));
   });
   // The guard creates its terminal file before launch; only the collected proof is final.
   let failure=null;
   verdict.catch(error=>{failure=error;});
   return {assertNoTerminalFailure(){if(failure)throw failure;},async finish(){
    await verdict;
    const file=path.join(result,resultName),value=JSON.parse(fs.readFileSync(file,'utf8'));
    if(!validate(value))throw Error('Owned '+id+' omitted original coverage');
    return {value,execution:{schemaVersion:1,process:packagePin(processReceipt),result:packagePin(file),parentDeadlineEpochMs:deadlineEpochMs,parallelWithOriginalNative:true}};
   },async stop(){const row=await producer.cancel();await proof;return {process:packagePin(processReceipt),job:row.rawExecution.job};}};
  };
  onRelatedLaunchers({
   retained:()=>launch('retained-session-repair','retained-session','tools/decky_retained_session_repair_selftest.mjs','retained-session-repair','retained-session-repair.json',[],v=>v.pass&&v.completeRegression,resourceRuntime.toolCleanupPolicy),
   trainer:()=>launch('trainer-foreground','trainer-foreground','tools/decky_trainer_foreground_selftest.mjs','trainer-foreground','result.json',['--out'],v=>v.passed===true&&v.uncertainFallbackNegativeDetected===true&&v.nativeShellCases>0&&v.sourceWiringChecks===2&&v.realProcessLaunches===0&&v.realRegistryWrites===0&&v.realSteamActions===0&&v.physicalFseAcceptance===false),
  });
 }
 allocateResourceBudget(deadlineEpochMs);
 return report;
 }catch(error){executionError=error;throw error;}
 finally{
  const cleanupErrors=[];
  for(const {family,producer}of resourceOwnedProducers){try{const proof=await producer.cancel();if(proof.rawExecution?.collectionComplete!==true||proof.rawExecution?.job?.disposed!==true)throw Error('Owned resource '+family+' collection incomplete');}catch(error){cleanupErrors.push(error);}}
  const previouslyFailed=executionError!==null;
  if(!previouslyFailed&&!cleanupErrors.length&&resourceOwnedProducers.length){
   try{allocateResourceBudget(deadlineEpochMs);}catch(error){executionError=error;}
  }
  if(executionError||cleanupErrors.length){
   try{fs.writeFileSync(path.join(out,'resource-execution-failure.json'),JSON.stringify({status:'FAIL',error:String(executionError?.stack??executionError??''),cleanupErrors:cleanupErrors.map(error=>String(error.stack??error)),resourceExecutions:report.resourceExecutions,resourceScheduling:{...report.resourceScheduling,elapsedMs:performance.now()-resourceStarted}},null,2)+'\n',{flag:'wx'});}
   catch(recordingError){throw new AggregateError([...(executionError?[executionError]:[]),...cleanupErrors,recordingError],'Resource failure receipt could not be recorded: '+(executionError?.message??'retirement not proven')+'; '+recordingError.message);}
  }
  if(cleanupErrors.length)throw new AggregateError([...(executionError?[executionError]:[]),...cleanupErrors],executionError?'Resource execution failed; retirement not proven: '+executionError.message:'Owned resource retirement not proven');
  if(!previouslyFailed&&executionError)throw executionError;
 }
}
