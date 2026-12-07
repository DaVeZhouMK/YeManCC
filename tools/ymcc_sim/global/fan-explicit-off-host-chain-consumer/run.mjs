import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
import {MODULE,CASE_ID,REPO,getFanExplicitOffHostChainAdapters} from './adapter.mjs';import {need,hash,read,within,projectFaultSource} from './contract.mjs';
const write=(file,value)=>fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n');
export function explicitOffJobBudget(inherited,now=Date.now()){
 const parent=inherited===undefined?Infinity:Number(inherited);
 need(inherited===undefined||(/^[1-9]\d*$/.test(inherited)&&Number.isSafeInteger(parent)),'EXPLICIT_CHAIN_PARENT_DEADLINE_INVALID');
 const deadline=Math.min(now+195000,parent-7500);
 need(deadline-now>2500,'EXPLICIT_CHAIN_PARENT_DEADLINE_EXHAUSTED');
 return {deadline,timeoutMs:deadline-now+5000};
}
export function parseArgs(args){need((args.length===2||args.length===3&&args[2]==='--allowed-pair')&&args[0]==='--evidence-dir'&&path.isAbsolute(args[1])&&!/[\0\r\n]/.test(args[1]),'EXPLICIT_CHAIN_ARGUMENTS');const root=path.resolve(args[1]);need(!within(REPO,root)&&!fs.existsSync(root),'EXPLICIT_CHAIN_FRESH_EXTERNAL_EVIDENCE');return{root,allowedPair:args.length===3};}
export function ownedJobCompleted(job,stdout,deadline){
 const markers=stdout.replace(/^\uFEFF/,'').split(/\r?\n/).filter(line=>line.startsWith('YMCC_SIM_OWNED_JOB'));
 return job?.status==='EXITED'&&job.exitCode===0&&job.rootExitCode===0&&job.jobAssigned===true&&job.jobDisposed===true&&
  job.childExitedBeforeReturn===true&&job.zeroObservedBeforeDispose===true&&job.activeProcessesFinal===0&&
  job.terminationRequested===false&&job.cleanupError===null&&job.deadlineExpired===false&&job.deadlineEpochMs===deadline&&
  Number.isSafeInteger(job.childPid)&&job.childPid>0&&markers.length===1&&markers[0]===`YMCC_SIM_OWNED_JOB childPid=${job.childPid}`;
}
function walk(root){const files=[];function visit(dir){for(const row of fs.readdirSync(dir,{withFileTypes:true})){if(row.name==='node_modules')continue;need(!row.isSymbolicLink(),'EXPLICIT_CHAIN_OUTPUT_REPARSE');const file=path.join(dir,row.name);if(row.isDirectory())visit(file);else if(row.isFile())files.push(file);else throw Error('EXPLICIT_CHAIN_OUTPUT_TYPE');need(files.length<=1200,'EXPLICIT_CHAIN_OUTPUT_BOUND');}}visit(root);return files.sort();}
export function collectClosingEvidence(repo,root,sources,tools){
 const pending=new Map();
 for(const row of sources){
  need(hash(path.join(repo,row.path))===row.sha256,'EXPLICIT_CHAIN_SOURCE_CHANGED_DURING_EXECUTION:'+row.path);
  pending.set(path.join(root,'input-sources',row.path),row);
 }
 for(const row of tools)need(hash(row.path)===row.sha256,'EXPLICIT_CHAIN_TOOL_CHANGED_DURING_EXECUTION');
 const inventory=walk(root).map(file=>{
  const sha256=hash(file),row=pending.get(file);
  if(row){need(sha256===row.sha256,'EXPLICIT_CHAIN_SOURCE_CHANGED_DURING_EXECUTION:'+row.path);pending.delete(file);}
  return {path:file,sha256};
 });
 need(pending.size===0,'EXPLICIT_CHAIN_SNAPSHOT_OUTPUT_MISSING');
 return [...sources,...inventory];
}
export function reviewedSourceMap(rows){
 const reviewed=new Map(rows.map(row=>[row.path,row.sha256]));
 need(reviewed.size===rows.length,'EXPLICIT_CHAIN_DUPLICATE_REVIEWED_SOURCE');
 need(reviewed.size>0&&[...reviewed.values()].every(digest=>typeof digest==='string'&&/^[a-f0-9]{64}$/.test(digest)),'EXPLICIT_CHAIN_INVALID_REVIEWED_SOURCE_HASHES');
 return reviewed;
}
export function verifyManagedCompileInputs(contract,declared){
 const drift=new Set();
 for(const project of contract.projects)
  for(const entry of project.compile)
   if(!declared.has(entry.source)||declared.get(entry.source)!==entry.sha256)drift.add(entry.source);
 need(drift.size===0,'EXPLICIT_CHAIN_MANAGED_SOURCE_DRIFT:'+ [...drift].join(','));
}
export function verifyFaultProjection(fault,declared,readSource){
 need(declared.get(fault.source)===fault.originalSourceSha256,'ORIGINAL_FAULT_SOURCE_IDENTITY');
 return projectFaultSource(fault,readSource(fault.source));
}
export function verifyAllowedPair(worker,fault){
 const positive=worker.positiveModes?.[0],negative=worker.negative;
 need(worker.status==='PASS_ALLOWED_PAIR'&&worker.positiveModes?.length===1&&positive?.mode==='allowed'&&positive.fault===false&&positive.checks===82&&positive.failedChecks?.length===0&&positive.timelineValidation?.status==='PASS'&&negative?.mode==='allowed'&&negative.fault===true&&negative.checks===82&&negative.failedChecks?.length===1&&negative.failedChecks[0].name===fault.expectedManagedFailure&&negative.failedChecks[0].passed===false&&negative.originalOutput?.error===fault.expectedTsError&&negative.timelineValidation?.status==='PASS','EXPLICIT_CHAIN_ALLOWED_PAIR_INCOMPLETE');
}
export function claimEvidenceRoot(root){
 fs.mkdirSync(path.dirname(root),{recursive:true});
 fs.mkdirSync(root);
}
export async function runExplicitOff(root,{allowedPair=false}={}){
 const inherited=process.env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS;
 explicitOffJobBudget(inherited);
 need(path.isAbsolute(root)&&!within(REPO,root)&&!fs.existsSync(root),'EXPLICIT_CHAIN_FRESH_EXTERNAL_EVIDENCE');const spec=read(path.join(REPO,MODULE,'spec.json')),tool=read(path.join(REPO,MODULE,'toolchain-inputs.json')),[adapter]=getFanExplicitOffHostChainAdapters();need(fs.realpathSync(process.execPath)===fs.realpathSync(tool.node),'EXPLICIT_CHAIN_PINNED_NODE');
 const reviewed=reviewedSourceMap(spec.reviewedSourceHashes);
 const sources=adapter.evidenceInputs.map(relative=>{need(!path.isAbsolute(relative)&&!relative.split(/[\\/]/).includes('..')&&within(fs.realpathSync(REPO),fs.realpathSync(path.join(REPO,relative))),'EXPLICIT_CHAIN_SOURCE_ESCAPE');return{path:relative,sha256:hash(path.join(REPO,relative))};});
 const declared=new Map(sources.map(row=>[row.path,row.sha256]));
 const drift=[...reviewed].filter(([file,digest])=>declared.get(file)!==digest).map(([file])=>file);
 need(drift.length===0,'EXPLICIT_CHAIN_REVIEWED_SOURCE_DRIFT:'+drift.join(','));
 verifyManagedCompileInputs(read(path.join(REPO,MODULE,'managed-compiler-contract.json')),declared);
 verifyFaultProjection(spec.fault,declared,file=>fs.readFileSync(path.join(REPO,file)));
 for(const row of tool.files)need(hash(row.path)===row.sha256,'EXPLICIT_CHAIN_TOOL_DRIFT:'+row.path);
 claimEvidenceRoot(root);
 try{
  for(const row of sources){const destination=path.join(root,'input-sources',row.path);fs.mkdirSync(path.dirname(destination),{recursive:true});fs.copyFileSync(path.join(REPO,row.path),destination);need(hash(destination)===row.sha256,'EXPLICIT_CHAIN_SNAPSHOT_DRIFT');}
  write(path.join(root,'input-snapshot.json'),{schemaVersion:1,sources,toolArtifacts:tool.files,meaning:'Declared current compiler/framework/runtime allowlist; actual compiler ledgers and loaded-assembly identities record consumption separately'});
  const leaf=path.join(root,'input-sources',MODULE),argsFile=path.join(root,'job-arguments.json');write(argsFile,['-Node',tool.node,'-Worker',path.join(leaf,'worker.mjs'),'-Root',root]);
  const {deadline,timeoutMs}=explicitOffJobBudget(inherited),jobPath=path.join(root,'owned-job-accounting.json');
  const args=['-NoLogo','-NoProfile','-NonInteractive','-File',path.join(root,'input-sources/tools/ymcc_sim/global/host-process.ps1'),'-ScriptPath',path.join(leaf,'worker.ps1'),'-ArgumentsPath',argsFile,'-DeadlineEpochMs',String(deadline),'-CleanupReserveMs','2500','-DeadlineReceiptPath',jobPath],env={...process.env,ESBUILD_BINARY_PATH:tool.esbuildExecutable,YMCC_FAN_WORKER_DEADLINE_MS:String(deadline-2500)};delete env.NODE_OPTIONS;delete env.NODE_PATH;delete env.NODE_V8_COVERAGE;
  env.YMCC_FAN_EXPLICIT_OFF_SCOPE=allowedPair?'allowed-pair':'full';
  const child=spawnSync(tool.pwsh,args,{cwd:REPO,env,windowsHide:true,encoding:'utf8',timeout:timeoutMs,maxBuffer:5*1024*1024});fs.writeFileSync(path.join(root,'job.stdout.log'),child.stdout??'');fs.writeFileSync(path.join(root,'job.stderr.log'),child.stderr??'');
  const ownedJobObserved=(child.stdout??'').includes('YMCC_SIM_OWNED_JOB childPid=');
  const ownedJobVerified=fs.existsSync(jobPath)&&ownedJobCompleted(read(jobPath),child.stdout??'',deadline);
  write(path.join(root,'owned-job.json'),{program:tool.pwsh,args,exitCode:child.status,error:child.error?.code??null,signal:child.signal,ownedJobObserved,ownedJobVerified,jobPath});
  need(child.status===0&&!child.error&&!child.signal&&ownedJobVerified,'EXPLICIT_CHAIN_OWNED_JOB_INCOMPLETE');
  if(allowedPair){
   const worker=read(path.join(root,'worker-result.json'));
   verifyAllowedPair(worker,spec.fault);
   const sourceHashes=collectClosingEvidence(REPO,root,sources,tool.files);
   need(inherited===undefined||Date.now()<Number(inherited),'EXPLICIT_CHAIN_PARENT_DEADLINE_EXHAUSTED');
   const result={...worker,id:CASE_ID,sourceHashes,ownedJobVerified:true,fullAcceptance:'NOT_RUN'};
   write(path.join(root,'result.json'),result);return result;
  }
  const worker=read(path.join(root,'worker-result.json'));need(worker.status==='PASS'&&worker.passed===true&&worker.reviewedTsUnchanged===true&&worker.nativePowerEvidence?.status==='PASS'&&worker.nativePowerEvidence.checks===13&&worker.hostSupplementalEvidence?.status==='PASS'&&worker.hostSupplementalEvidence.checks===50&&worker.hostSupplementalEvidence.groups.length===4&&worker.positiveModes.every(row=>row.timelineValidation?.status==='PASS')&&worker.negative?.timelineValidation?.status==='PASS'&&worker.originalManagedCheckStatementsUnchanged===true&&worker.positiveModes.length===5&&worker.positiveManagedChecks===412&&worker.exactOriginalFaultChecks===1&&worker.originalHarnessOtherChecksInFault===81,'EXPLICIT_CHAIN_WORKER_INCOMPLETE');
  const sourceHashes=collectClosingEvidence(REPO,root,sources,tool.files);
  const result={schemaVersion:1,id:CASE_ID,status:'PASS',passed:true,mandatoryOriginalModes:4,additionalOriginalTsMode:'empty-apply',positiveModes:worker.positiveModes,positiveManagedChecks:412,negative:worker.negative,exactOriginalFaultChecks:1,otherOriginalChecksInFault:81,nativePowerEvidence:worker.nativePowerEvidence,hostSupplementalEvidence:worker.hostSupplementalEvidence,reviewedTsUnchanged:true,originalTsUnchanged:worker.originalTsUnchanged,historicalOriginalTsSha256:worker.historicalOriginalTsSha256,originalManagedCheckStatementsUnchanged:true,originalPs1NotExecuted:true,actualTsCompilerInputs:spec.actualOriginalTsCompilerInputs,managedCompilerLedger:worker.managedCompilerLedger,sourceHashes,sourceChanges:[],inputConsumerStateFeedback:{input:'Original OFF while native/Host is in sleep boundary, subsequent manual request under ready/current vs sleeping/stale generation; empty resume/apply original branches',consumer:'Actual FanHostLifecycle.disable -> HttpFanApiAdapter -> authenticated LocalFanHostServer.HandleAsync -> FanHostEngine.CancelControlIntent and Open/OpenEvents/Acquire/Enable -> final Close',state:'Ready/native current permits original mock control; actual sleeping/stale/empty apply refuses without control endpoints; listener completes; original engine disposal flags preserved without claiming all disposed',feedback:'Original TS ok/error raw bytes, all managed checks, exact one semantic rearm fault, actual authenticated HTTP request/response state and loaded private Host identity'},boundary:{ownedWindowsJob:true,explicitMockBackend:true,realAuthenticatedLoopbackHttp:true,productionHostMain:false,productionMachineMutex:false,realHC:false,targetNativeImports:0,realNativeIPC:false,controlledStaSupplement:true,realHcInitialization:false,installedPayloadWrites:false,osSleep:false,physicalAcceptance:false,legacyMockHardwareWriteFlagsAreNotPhysicalProof:true},productChangesDuringExecution:0,productFixSources:['src/bridge/fanHost.ts'],fullProductAcceptance:false,fullGoalComplete:false};need(inherited===undefined||Date.now()<Number(inherited),'EXPLICIT_CHAIN_PARENT_DEADLINE_EXHAUSTED');write(path.join(root,'result.json'),result);return result;
 }catch(error){write(path.join(root,'failure.json'),{status:'FAIL',message:error.message,originalFailurePreserved:true,automaticRetry:false});throw error;}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){try{const{root,allowedPair}=parseArgs(process.argv.slice(2)),result=await runExplicitOff(root,{allowedPair});console.log(JSON.stringify({id:CASE_ID,status:result.status,positiveModes:result.positiveModes.length,positiveManagedChecks:result.positiveManagedChecks,semanticFaultChecks:1,sourceHashes:result.sourceHashes.length}));}catch(error){console.error(error.stack);process.exitCode=2;}}
