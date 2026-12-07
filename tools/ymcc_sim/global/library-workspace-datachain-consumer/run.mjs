import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {performance} from 'node:perf_hooks';
import {fileURLToPath} from 'node:url';
import {MODULE,FILES,HERE,spec,selectSpec,sha,need,json,save,inside,checkedFile,fingerprint,unchanged,extractVm,mutate,semanticVerdict,assertPlainDestination} from './contract.mjs';
const observeInputs=rows=>rows.map(row=>fingerprint(row.path));
const sameInputs=(before,after)=>before.length===after.length&&before.every((row,i)=>{
  const observed=after[i];
  return row.path===observed.path&&row.size===observed.size&&row.sha256===observed.sha256;
});
export function prepareCase({repoRoot,caseDir,faultId=null}) {
  repoRoot=fs.realpathSync(repoRoot);caseDir=path.resolve(caseDir);
  need(!inside(repoRoot,caseDir),'OUTPUT_MUST_BE_OUTSIDE_SOURCE');assertPlainDestination(caseDir);
  fs.mkdirSync(caseDir,{recursive:false});
  const tool=json(path.join(HERE,'toolchain-inputs.json')), node=fingerprint(process.execPath);
  need(tool.node.sha256===node.sha256&&tool.node.version===process.version,'NODE_IDENTITY_MISMATCH');
  const sourceInputs=spec.sourceInputs.map(relative=>({relative,...fingerprint(checkedFile(repoRoot,relative))}));
  const selected=selectSpec(sourceInputs[0].sha256);
  need(selected,'PRODUCER_IDENTITY_MISMATCH');
  const tools=[node,...FILES.map(f=>fingerprint(path.join(HERE,f)))];
  // Exactly two levels above sourceview/repo is this owned case directory.
  const view=path.join(caseDir,'sourceview','repo');fs.mkdirSync(view,{recursive:true});
  for(const row of sourceInputs){const dest=path.join(view,row.relative);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(row.path,dest);}
  let fault=null;
  if(faultId){const file=path.join(view,spec.sourceInputs[1]),before=fs.readFileSync(file,'utf8'),after=mutate(before,faultId);
    // Windows copies a frozen source's readonly bit; change only this owned negative copy.
    need(inside(view,fs.realpathSync(file))&&fs.lstatSync(file).isFile(),'MUTATION_COPY_SCOPE_REQUIRED');
    fs.chmodSync(file,fs.statSync(file).mode|0o200);
    fs.writeFileSync(file,after);fault={...spec.faults.find(f=>f.id===faultId),source:spec.sourceInputs[1],beforeSha256:sha(before),afterSha256:sha(after),changedFiles:1};}
  const viewInputs=sourceInputs.map(row=>({relative:row.relative,...fingerprint(path.join(view,row.relative))}));
  need(viewInputs.every((row,i)=>row.sha256===sourceInputs[i].sha256 || (faultId&&i===1)),'SOURCEVIEW_COPY_NOT_EXACT');
  const vm=extractVm(fs.readFileSync(path.join(view,spec.sourceInputs[1]),'utf8'),selected);
  save(path.join(caseDir,'vm-inputs.json'),vm);
  const report=path.join(caseDir,'Build','CustomSteamLibrary','ui-datachain-summary.json'),trace=path.join(caseDir,'trace.json');
  need(path.resolve(view,'../../Build')===path.join(caseDir,'Build'),'ORIGINAL_BUILD_GUARD_LAYOUT_INVALID');
  const configFile=path.join(caseDir,'observer-config.json');
  save(configFile,{reads:viewInputs,vm,report,trace});
  const plan={schemaVersion:1,repoRoot,caseDir,view,report,trace,configFile,faultId,fault,sourceInputs,viewInputs,tools,vm,configIdentity:fingerprint(configFile),vmIdentity:fingerprint(path.join(caseDir,'vm-inputs.json')),outputBefore:{reportExists:fs.existsSync(report),traceExists:fs.existsSync(trace)},startedAt:new Date().toISOString()};
  save(path.join(caseDir,'plan.json'),plan);return plan;
}
export function executeCase(plan, deadline=performance.now()+spec.timeoutMs) {
  need(unchanged([...plan.sourceInputs,...plan.viewInputs,...plan.tools,plan.configIdentity,plan.vmIdentity]),'PRE_EXECUTION_INPUT_CHANGED');
  need(!fs.existsSync(plan.report)&&!fs.existsSync(plan.trace),'FRESH_OUTPUT_REQUIRED');
  const started=Date.now();
  const env={SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,TEMP:plan.caseDir,TMP:plan.caseDir,YMCC_WORKSPACE_CONFIG:plan.configFile};
  const args=['--experimental-permission','--allow-fs-read='+plan.caseDir,'--allow-fs-read='+HERE,'--allow-fs-write='+plan.caseDir,'--require',path.join(HERE,'observe.cjs'),path.join(plan.view,spec.sourceInputs[0]),plan.report];
  const remaining=Math.floor(deadline-performance.now());
  const child=remaining>0?spawnSync(process.execPath,args,{cwd:plan.view,env,shell:false,windowsHide:true,encoding:'utf8',timeout:Math.min(remaining,spec.timeoutMs),maxBuffer:2*1024*1024}):
    {status:null,signal:null,error:{code:'SUITE_BUDGET_EXHAUSTED',message:'No time remains before child launch'}};
  const childResult={exitCode:child.status,signal:child.signal,error:child.error?{code:child.error.code,message:child.error.message}:null,durationMs:Date.now()-started,args,node:fingerprint(process.execPath)};
  fs.writeFileSync(path.join(plan.caseDir,'stdout.txt'),child.stdout??'',{flag:'wx'});
  fs.writeFileSync(path.join(plan.caseDir,'stderr.txt'),child.stderr??'',{flag:'wx'});
  save(path.join(plan.caseDir,'child.json'),childResult);
  return evaluateCase(plan,childResult);
}
export function evaluateCase(plan,child) {
  const reasons=[];
  const check=(value,reason)=>{if(!value)reasons.push(reason);return value;};
  check(!plan.outputBefore.reportExists&&!plan.outputBefore.traceExists,'OUTPUT_NOT_FRESH');
  check(!child.error&&!child.signal&&Number.isInteger(child.exitCode),'CHILD_EXECUTION_INCOMPLETE');
  let report=null,trace=null,reportBytes=null;
  try{reportBytes=fs.readFileSync(plan.report);report=JSON.parse(reportBytes.toString('utf8'));trace=json(plan.trace);}catch{reasons.push('FRESH_REPORT_OR_TRACE_MISSING');}
  if(trace){
    check(trace.finished===true&&Array.isArray(trace.forbidden)&&trace.forbidden.length===0,'OBSERVER_CONTROL_FAILURE');
    check(trace.node.path===process.execPath&&trace.node.version===process.version,'ACTUAL_NODE_MISMATCH');
    check(JSON.stringify(trace.vm.map(v=>({sha256:v.sha256,code:v.code,completed:v.completed})))===JSON.stringify(plan.vm.map(v=>({sha256:v.sha256,code:v.code,completed:true}))),'ACTUAL_VM_INPUT_MISMATCH');
    check(plan.viewInputs.every(row=>trace.reads.some(r=>path.resolve(r.path)===row.path&&r.sha256===row.sha256)),'SOURCE_READ_NOT_OBSERVED');
    check(trace.reads.every(r=>plan.viewInputs.some(row=>row.path===path.resolve(r.path)&&row.sha256===r.sha256)),'UNREVIEWED_READ');
    check(trace.writes.length===1&&trace.writes[0]===plan.report,'ORIGINAL_OUTPUT_WRITE_NOT_OBSERVED');
    check(trace.nonBuiltinModulesUsed.length===0,'NON_BUILTIN_TOOL_USED');
  }
  if(report){
    try{check(fs.readFileSync(path.join(plan.caseDir,'stdout.txt'),'utf8')===reportBytes.toString('utf8')+'\n','RAW_REPORT_STDOUT_DIFFER');}catch{reasons.push('RAW_STDOUT_MISSING');}
  }
  const files=['stdout.txt','stderr.txt','child.json','plan.json','observer-config.json','vm-inputs.json',...(fs.existsSync(plan.report)?['Build/CustomSteamLibrary/ui-datachain-summary.json']:[]),...(fs.existsSync(plan.trace)?['trace.json']:[])];
  const outputAfter=files.map(f=>{const file=path.join(plan.caseDir,f);return file===plan.report&&reportBytes?
    {path:file,size:reportBytes.length,sha256:sha(reportBytes)}:fingerprint(file);});
  const sourceAfter=observeInputs(plan.sourceInputs),vmInputAfter=observeInputs(plan.viewInputs),toolAfter=observeInputs(plan.tools);
  // The verdict must compare the same closing fingerprints that the receipt records.
  const identityFailures=[];
  if(!sameInputs(plan.sourceInputs,sourceAfter))identityFailures.push('SOURCE_CHANGED');
  if(!sameInputs(plan.viewInputs,vmInputAfter))identityFailures.push('VM_SOURCE_CHANGED');
  if(!sameInputs(plan.tools,toolAfter))identityFailures.push('TOOL_CHANGED');
  if(!unchanged([plan.configIdentity,plan.vmIdentity]))identityFailures.push('VM_CONFIG_CHANGED');
  reasons.unshift(...identityFailures);
  const selected=selectSpec(plan.sourceInputs[0].sha256);
  const accepted=!!selected&&semanticVerdict({report,trace,exitCode:child.exitCode,faultId:plan.faultId,controlsOk:reasons.length===0,selected});
  if(!accepted&&reasons.length===0)reasons.push('ORIGINAL_CASE_OR_EXPECTED_ASSERTION_CONTRACT_FAILED');
  return {schemaVersion:1,kind:plan.faultId?'semantic-negative':'original-positive',faultId:plan.faultId,accepted,semanticDetected:!!plan.faultId&&accepted,controlStatus:reasons.length?'FAIL':'PASS',controlFailures:reasons,caseDir:plan.caseDir,originalResult:Array.isArray(report?.cases)?{allPassed:report.allPassed,caseCount:report.caseCount,failed:report.cases.filter(c=>c?.passed===false)}:null,child,outputBefore:plan.outputBefore,outputAfter,sourceBefore:plan.sourceInputs,sourceAfter,vmInputBefore:plan.viewInputs,vmInputAfter,toolBefore:plan.tools,toolAfter,fault:plan.fault};
}
export function runCaseSequence(faultIds, runAndRecord, hasTime=()=>true) {
  const receipts=[];
  for(const faultId of faultIds){
    if(!hasTime())break;
    const receipt=runAndRecord(faultId);
    receipts.push(receipt);
    if(receipt.accepted!==true)break;
  }
  return receipts;
}
export function suiteDeadline(inherited,wallNow=Date.now(),monotonicNow=performance.now()) {
  if(inherited===undefined)return monotonicNow+spec.timeoutMs;
  const end=Number(inherited);
  need(/^[1-9]\d*$/.test(inherited)&&Number.isSafeInteger(end),'INVALID_INHERITED_DEADLINE');
  return monotonicNow+Math.min(spec.timeoutMs,end-wallNow);
}
export function runSuite({repoRoot,outDir,currentRoot=null}) {
  let deadline,budgetRefusal;
  try{deadline=suiteDeadline(process.env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS);}
  catch(error){if(error.message!=='INVALID_INHERITED_DEADLINE')throw error;budgetRefusal=error.message;}
  repoRoot=fs.realpathSync(repoRoot);outDir=path.resolve(outDir);
  need(!inside(repoRoot,outDir),'OUTPUT_MUST_BE_OUTSIDE_SOURCE');assertPlainDestination(outDir);
  fs.mkdirSync(path.dirname(outDir),{recursive:true});fs.mkdirSync(outDir);
  const start=Date.now(),faultIds=[null,...spec.faults.map(f=>f.id)];
  if(budgetRefusal||performance.now()>=deadline){
    const result={schemaVersion:1,status:'FAIL',ok:false,repoRoot,outDir,reason:budgetRefusal??'SUITE_BUDGET_EXHAUSTED',
      deadlineMet:false,receipts:[],notRunFaultIds:faultIds,sourceHashes:[],artifactInputs:[],
      inputUnchanged:null,ownedOutputs:[],timeoutMs:spec.timeoutMs,durationMs:Date.now()-start};
    save(path.join(outDir,'result.json'),result);return result;
  }
  const topInputs=spec.sourceInputs.map(f=>fingerprint(checkedFile(repoRoot,f)));
  const manifestFile=path.join(repoRoot,'.ymcc-source-snapshot','manifest.json');let snapshot=null,manifestIdentity=null;
  if(fs.existsSync(manifestFile)){
    const manifestBytes=fs.readFileSync(manifestFile);
    const manifest=JSON.parse(manifestBytes.toString('utf8'));
    const sameRoot=typeof manifest.snapshotRoot==='string'&&path.resolve(manifest.snapshotRoot).toLowerCase()===repoRoot.toLowerCase();
    need(['PASS','FAIL'].includes(manifest.status)&&manifest.kind==='ymcc-fixed-source-snapshot'&&sameRoot&&Array.isArray(manifest.files)&&manifest.files.length>0,'COMPLETED_SNAPSHOT_REQUIRED');
    const rows=spec.sourceInputs.map((relative,i)=>{const matches=manifest.files.filter(r=>r.path===relative),row=matches[0];need(matches.length===1&&row&&topInputs[i].sha256===row.sha256,'SNAPSHOT_SOURCE_IDENTITY_MISMATCH');return row;});
    manifestIdentity={path:manifestFile,size:manifestBytes.length,sha256:sha(manifestBytes)};
    snapshot={...manifestIdentity,status:manifest.status,sourceRoot:manifest.sourceRoot,snapshotRoot:manifest.snapshotRoot,completeFileCount:manifest.files.length,consumedRows:rows,wholeSnapshotReverifiedByThisModule:false};
  }
  topInputs.push(...FILES.map(f=>fingerprint(path.join(HERE,f))));
  const nodeIndex=topInputs.length;
  topInputs.push(fingerprint(process.execPath));
  if(manifestIdentity)topInputs.push(manifestIdentity);
  const currentBefore=currentRoot?spec.sourceInputs.map(f=>({relative:f,...fingerprint(checkedFile(currentRoot,f))})):null;
  const receipts=runCaseSequence(faultIds,faultId=>{
    const plan=prepareCase({repoRoot,caseDir:path.join(outDir,faultId||'positive'),faultId});
    const receipt=executeCase(plan,deadline);save(path.join(plan.caseDir,'receipt.json'),receipt);return receipt;
  },()=>performance.now()<deadline);
  const currentAfter=currentRoot?spec.sourceInputs.map(f=>({relative:f,...fingerprint(checkedFile(currentRoot,f))})):null;
  const inputAfter=topInputs.map((row,i)=>fingerprint(i<spec.sourceInputs.length?checkedFile(repoRoot,spec.sourceInputs[i]):row.path));
  const inputUnchanged=sameInputs(topInputs,inputAfter),currentUnchanged=currentBefore===null||sameInputs(currentBefore,currentAfter);
  const deadlineMet=performance.now()<deadline;
  const ok=deadlineMet&&receipts.length===faultIds.length&&receipts.every(r=>r.accepted===true)&&inputUnchanged&&currentUnchanged;
  const result={schemaVersion:1,status:ok?'PASS':'FAIL',ok,scope:'library.workspace-ui normalization and artwork original Node VM plus original HTML checks',repoRoot,outDir,snapshot,currentIdentity:currentBefore?{root:currentRoot,before:currentBefore,after:currentAfter,unchanged:currentUnchanged,matchesConsumedSource:currentBefore.every((r,i)=>r.sha256===topInputs[i].sha256)}:null,sourceHashes:spec.sourceInputs.map((f,i)=>({path:f,sha256:inputAfter[i].sha256})),artifactInputs:[inputAfter[nodeIndex]],sourceInputs:spec.sourceInputs,ownedOutputs:receipts.map(r=>r.caseDir),inputBefore:topInputs,inputAfter,inputUnchanged,receipts,timeoutMs:spec.timeoutMs,durationMs:Date.now()-start,boundary:{hcFixed24Reopened:false,nativeWorkspace80OperationsCovered:false,browserUsed:false,esbuildUsed:false,vueUsed:false,deviceOrSteamStarted:false,realLibraryFilesRead:false,wholeGlobalAccepted:false,currentSourceApprovalGranted:false}};
  result.deadlineMet=deadlineMet;
  result.notRunFaultIds=faultIds.slice(receipts.length);
  if(!deadlineMet)result.reason='SUITE_BUDGET_EXHAUSTED';
  save(path.join(outDir,'result.json'),result);return result;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const args=process.argv.slice(2),options={};
  for(let i=0;i<args.length;i+=2){need(['--repo','--evidence-dir','--current-root'].includes(args[i])&&args[i+1],'INVALID_ARGUMENT');options[args[i]]=args[i+1];}
  try{const result=runSuite({repoRoot:options['--repo']||path.resolve(HERE,'../../../..'),outDir:options['--evidence-dir']||process.env.YMCC_SIM_EVIDENCE_DIR,currentRoot:options['--current-root']||null});console.log(JSON.stringify({status:result.status,receipts:result.receipts.map(r=>({kind:r.kind,fault:r.faultId,accepted:r.accepted,failures:r.controlFailures})),durationMs:result.durationMs}));process.exitCode=result.ok?0:1;}catch(error){console.error(JSON.stringify({status:'TOOL_CONTROL_FAILURE',semanticDetected:false,error:error.stack}));process.exitCode=2;}
}
