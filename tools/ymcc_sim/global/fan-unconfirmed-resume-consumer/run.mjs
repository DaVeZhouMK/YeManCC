import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';import {MODULE,REPO,CASE_ID,moduleSources,resumeTools} from './adapter.mjs';
import {displayOwnerDirectory,fixturePowerShellJobEnvironment as resumeJobEnvironment} from '../../../boot_modes_fixture/harness.mjs';
export {resumeJobEnvironment};
const need=(v,c)=>{if(!v)throw Error(c);},read=f=>JSON.parse(fs.readFileSync(f,'utf8')),sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'),write=(f,v)=>fs.writeFileSync(f,JSON.stringify(v,null,2)+'\n');
export const inside=(root,target)=>{const r=path.relative(root,target);return r===''||(r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r));};
function freshEvidence(value){
 need(typeof value==='string'&&path.isAbsolute(value),'FAN_UNCONFIRMED_FRESH_EXTERNAL_EVIDENCE');
 const root=displayOwnerDirectory(value);
 need(!inside(REPO,root)&&!fs.lstatSync(root,{throwIfNoEntry:false}),'FAN_UNCONFIRMED_FRESH_EXTERNAL_EVIDENCE');
 return root;
}
export function parseArgs(args){need(args.length===2&&args[0]==='--evidence-dir'&&typeof args[1]==='string'&&path.isAbsolute(args[1])&&!/[\0\r\n]/.test(args[1]),'FAN_UNCONFIRMED_ARGUMENTS');return {root:freshEvidence(args[1])};}
export function verifyReport(report,spec,{fault=null}={}){
 need(report&&JSON.stringify(Object.keys(report).sort())===JSON.stringify(['checks','hardwareCalls','ok','results','scope']),'FAN_UNCONFIRMED_REPORT_SHAPE');need(report.checks===30&&report.hardwareCalls===0&&report.scope===spec.originalScope&&typeof report.ok==='boolean'&&Array.isArray(report.results)&&report.results.length===30,'FAN_UNCONFIRMED_REPORT_INCOMPLETE');need(JSON.stringify(report.results.map(r=>r.name))===JSON.stringify(spec.expectedNames)&&new Set(report.results.map(r=>r.name)).size===30,'FAN_UNCONFIRMED_ORIGINAL_ORDER');const failed=[];
 for(const[index,row]of report.results.entries()){need(typeof row.ok==='boolean','FAN_UNCONFIRMED_ROW_STATUS');if(row.ok)need(row.evidence&&typeof row.evidence==='object'&&!Array.isArray(row.evidence)&&!Object.hasOwn(row,'error'),'FAN_UNCONFIRMED_SUCCESS_EVIDENCE');else{need(typeof row.error==='string'&&Array.isArray(row.calls)&&row.counts&&typeof row.counts==='object','FAN_UNCONFIRMED_FAILURE_EVIDENCE');for(const key of['launches','stops','handshakes','identities','powerReads'])need(Number.isInteger(row.counts[key])&&row.counts[key]>=0,'FAN_UNCONFIRMED_FAILURE_COUNTERS');failed.push({index,name:row.name,error:row.error});}}
 const assertions=failed.filter(r=>r.error.startsWith('AssertionError [ERR_ASSERTION]:')).length;if(fault)need(report.ok===false&&JSON.stringify(failed)===JSON.stringify(fault.expectedFailures)&&assertions===20&&failed.length-assertions===5,'FAN_UNCONFIRMED_EXACT_SOURCE_FAULT');else need(report.ok===true&&failed.length===0,'FAN_UNCONFIRMED_ORIGINAL_ASSERTION_FAILED');return{checks:30,passedRows:30-failed.length,failedRows:failed.length,assertionFailures:assertions,productionErrors:failed.length-assertions,exactFailures:failed,orderedNames:report.results.map(r=>r.name)};
}
export function verifyExecution(raw,spec,{fault=null,leaf=false}={}){
 need(!raw.error&&!raw.signal&&raw.exitCode===(fault?1:0),'FAN_UNCONFIRMED_PROCESS_NOT_COMPLETE');const b=raw.boundary;need(b&&b.kind==='fan-global-runtime-boundary'&&b.exitCode===raw.exitCode&&b.status===(fault?'FAIL':'PASS')&&b.explicitExitCalled===false&&Array.isArray(b.denied)&&b.denied.length===0,'FAN_UNCONFIRMED_RUNTIME_BOUNDARY');for(const key of['realNetwork','realChildProcess','nativeLibraryLoad','writesOutsideEvidence','realHostMain','hardwareAccess','operatingSystemSleep'])need(b.boundaries?.[key]===false,'FAN_UNCONFIRMED_RUNTIME_BOUNDARY');let report;try{report=JSON.parse(raw.stdout.trim());}catch{throw Error('FAN_UNCONFIRMED_SINGLE_FINAL_JSON');}
 if(leaf){verifyLeafReport(report,spec);return{leafControl:true,originalBusinessCase:false,report,naturalOriginalEndpoint:true};}
 return{...verifyReport(report,spec,{fault}),fault:fault?.id??null,naturalOriginalEndpoint:true,report};
}
export function verifyLeafCoverage(coverage,program,url,spec){
 need(coverage&&Array.isArray(coverage.result),'FAN_UNCONFIRMED_COVERAGE_MISSING');const scripts=coverage.result.filter(r=>r.url===url);need(scripts.length===1&&Array.isArray(scripts[0].functions),'FAN_UNCONFIRMED_COVERAGE_PROGRAM_BINDING');const result={};for(const[role,text]of Object.entries(spec.leafCoverageTexts)){const matches=scripts[0].functions.filter(f=>{const r=f.ranges?.[0];return r&&Number.isInteger(r.startOffset)&&Number.isInteger(r.endOffset)&&r.startOffset>=0&&r.endOffset<=program.length&&r.startOffset<r.endOffset&&program.slice(r.startOffset,r.endOffset)===text;});need(matches.length===1,'FAN_UNCONFIRMED_COVERAGE_FUNCTION_BINDING');const r=matches[0].ranges[0];need(Number.isInteger(r.count)&&r.count>=0,'FAN_UNCONFIRMED_COVERAGE_COUNT');result[role]={calls:r.count,functionName:matches[0].functionName,startOffset:r.startOffset,endOffset:r.endOffset};}need(result.fakeFindExact.calls===0&&result.nativeFindExact.calls===0&&result.memoryStart.calls>0&&result.memoryStop.calls>0,'FAN_UNCONFIRMED_ORIGINAL_LEAF_COVERAGE');return{...result,meaning:'Original30 scenarios do not call either proc lookup; real memory launcher methods are exercised. Captured fake lookup is separately proven by the leaf control, not counted as original business.'};
}
function walk(root){const files=[];function visit(dir){for(const e of fs.readdirSync(dir,{withFileTypes:true})){if(e.name==='node_modules')continue;const f=path.join(dir,e.name);need(!e.isSymbolicLink(),'FAN_UNCONFIRMED_OUTPUT_REPARSE');if(e.isDirectory())visit(f);else if(e.isFile())files.push(f);else throw Error('FAN_UNCONFIRMED_OUTPUT_TYPE');need(files.length<=550,'FAN_UNCONFIRMED_OUTPUT_LIMIT');}}visit(root);return files.sort();}
function verifyLeafReport(report,spec){need(report?.ok===true&&report.kind==='fan-unconfirmed-resume-leaf-boundary'&&report.capturedFakeFindExactCalls===2&&report.nativeExportCalls===0&&report.memoryLauncherStarts===1&&report.memoryLauncherStops===0&&report.hardwareCalls===0&&report.realPidControlled===false&&report.scope===spec.leafControlScope,'FAN_UNCONFIRMED_ACTUAL_FAKE_LEAF_NOT_PROVEN');}
export function verifyWorkerReceipt(worker,spec){
 need(worker?.status==='PASS'&&worker.passed===true&&worker.productChanges===0&&Array.isArray(worker.negatives)&&worker.negatives.length===spec.faults.length,'FAN_UNCONFIRMED_WORKER_INCOMPLETE');
 const exact=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const compiler=(row,inputs)=>need(row?.naturalOriginalEndpoint===true&&row.actualCompilerInputs===inputs.length&&row.actualCapturedInputs===inputs.length&&row.metadataDisabledBytesEqual===true&&row.rebuildExecuted===false,'FAN_UNCONFIRMED_WORKER_COMPILER_RECEIPT');
 for(const [row,fault] of [[worker.positive,null],...worker.negatives.map((row,i)=>[row,spec.faults[i]])]){
  compiler(row,spec.buildInputs);
  const failures=fault?.expectedFailures??[],assertions=failures.filter(r=>r.error.startsWith('AssertionError [ERR_ASSERTION]:')).length;
  need(row.fault===(fault?.id??null)&&row.checks===30&&row.passedRows===30-failures.length&&row.failedRows===failures.length&&row.assertionFailures===assertions&&row.productionErrors===failures.length-assertions&&exact(row.orderedNames,spec.expectedNames)&&exact(row.exactFailures,failures),'FAN_UNCONFIRMED_WORKER_ORIGINAL_ROWS');
  const coverage=row.leafCoverage;
  for(const [role,text] of Object.entries(spec.leafCoverageTexts)){
   const range=coverage?.[role];
   need(range&&Number.isInteger(range.startOffset)&&range.startOffset>=0&&Number.isInteger(range.endOffset)&&range.endOffset-range.startOffset===text.length&&Number.isInteger(range.calls)&&(role.startsWith('memory')?range.calls>0:range.calls===0),'FAN_UNCONFIRMED_WORKER_LEAF_COVERAGE');
  }
 }
 const leaf=worker.leafControl;
 compiler(leaf,spec.leafBuildInputs);
 need(leaf.leafControl===true&&leaf.originalBusinessCase===false&&leaf.leafCoverage===null&&exact(leaf.report,leaf.leafControlReport),'FAN_UNCONFIRMED_LEAF_PROOF_REQUIRED');
 verifyLeafReport(leaf.report,spec);
 return spec.buildInputs.length;
}
export function collectClosingEvidence(repo,root,sources,tools){
 const pending=new Map();
 for(const row of sources){
  need(sha(path.join(repo,row.path))===row.sha256,'FAN_UNCONFIRMED_SOURCE_CHANGED_DURING_RUN');
  pending.set(path.join(root,'input-sources',row.path),row.sha256);
 }
 for(const row of tools)need(sha(row.path)===row.sha256,'FAN_UNCONFIRMED_TOOLCHAIN_CHANGED_DURING_RUN');
 const inventory=walk(root).map(file=>{
  const sha256=sha(file);
  if(pending.has(file)){
   need(sha256===pending.get(file),'FAN_UNCONFIRMED_SOURCE_CHANGED_DURING_RUN');
   pending.delete(file);
  }
  return {path:file,sha256};
 });
 need(pending.size===0,'FAN_UNCONFIRMED_SNAPSHOT_OUTPUT_MISSING');
 return [...sources,...inventory];
}
export async function runPending(root){root=freshEvidence(root);const spec=read(path.join(REPO,MODULE,'spec.json')),tool=resumeTools();need(fs.realpathSync(process.execPath)===fs.realpathSync(tool.nodeExecutable),'FAN_UNCONFIRMED_NODE_IDENTITY');for(const r of tool.files)need(sha(r.path)===r.sha256,'FAN_UNCONFIRMED_TOOLCHAIN_CHANGED');
 const sources=[...new Set([...moduleSources(),...spec.sources])].map(relative=>{need(!path.isAbsolute(relative)&&!relative.split(/[\\/]/).includes('..'),'FAN_UNCONFIRMED_SOURCE_PATH');const real=fs.realpathSync(path.join(REPO,relative));need(inside(fs.realpathSync(REPO),real),'FAN_UNCONFIRMED_SOURCE_ESCAPE');return{path:relative,sha256:sha(real)};});freshEvidence(root);fs.mkdirSync(root);displayOwnerDirectory(root);try{for(const r of sources){const to=path.join(root,'input-sources',r.path);fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(path.join(REPO,r.path),to);need(sha(to)===r.sha256,'FAN_UNCONFIRMED_SOURCE_SNAPSHOT_CHANGED');}const frozen=path.join(root,'input-sources',MODULE),args=path.join(root,'job-arguments.json'),jobReceipt=path.join(root,'job-receipt.json');write(args,[path.join(frozen,'worker.mjs'),root]);const env=resumeJobEnvironment(root);const child=spawnSync(tool.powershellExecutable,['-NoLogo','-NoProfile','-File',path.join(root,'input-sources/tools/ymcc_sim/global/host-process.ps1'),'-ProgramPath',tool.nodeExecutable,'-ArgumentsPath',args,'-DeadlineReceiptPath',jobReceipt],{cwd:REPO,env,windowsHide:true,encoding:'utf8',timeout:65000,maxBuffer:4*1024*1024});fs.writeFileSync(path.join(root,'job.stdout.log'),child.stdout??'');fs.writeFileSync(path.join(root,'job.stderr.log'),child.stderr??'');need(child.status===0&&!child.error&&!child.signal&&(child.stdout??'').includes('YMCC_SIM_OWNED_JOB childPid='),'FAN_UNCONFIRMED_OWNED_JOB_INCOMPLETE');const job=read(jobReceipt);need(job.status==='EXITED'&&job.rootExitCode===0&&job.jobAssigned===true&&job.childExitedBeforeReturn===true&&job.zeroObservedBeforeDispose===true&&job.activeProcessesFinal===0&&job.terminationRequested===false,'FAN_UNCONFIRMED_OWNED_JOB_NOT_NATURAL_ZERO');const worker=read(path.join(root,'worker-result.json'));
 const compilerInputCount=verifyWorkerReceipt(worker,spec),sourceHashes=collectClosingEvidence(REPO,root,sources,tool.files);
 const result={schemaVersion:1,id:CASE_ID,status:'PASS',passed:true,originalChecks:30,positive:worker.positive,negatives:worker.negatives,leafControl:worker.leafControl,sourceHashes,sourceChanges:[],executedProductModules:['src/bridge/fanHost.ts actual public start/suspend/resume/apply and queue','src/bridge/fanApi.ts and api/ipc/diagnostic initialization'],compilerInputCount,executionScope:{originalScriptAndAssertionsUnchanged:true,virtualPowerGenerationNotGlobalVirtualClock:true,originalCaseCount:30,leafControlCases:1,leafControlIsNotAdditionalBusiness:true,compilerGraphIsNotWholeModuleOrCpuProviderExecution:true},inputConsumerStateFeedback:{input:'Original delayed initial/fresh handshakes, power/session/process/intent replacements and duplicate resume',consumer:'Actual FanHostLifecycle start/suspend/resume/apply and original NoIoHost',state:'Fresh permission and identity before replay; retire stale replies across owner/intent boundaries',feedback:'Original ordered30 complete JSON and natural endpoint; private fault has20 original assertion failures plus5 separate production refusals'},boundary:{ownedWindowsJob:true,nativeBridgeProvided:false,realPidControlled:false,hardwareAccess:false,operatingSystemSleep:false,installedApplication:false,productChanges:0},remainingGaps:['Original proc fake is installed but not invoked in the30 scenarios; separate leaf control proves actual captured fake calls2','Family labels are fixtures, not physical/OEM acceptance','No native sleep recovery API or backend70route handoff covered','Compiler inputs do not prove all functions or CPU/TDP/GPU consumers executed'],fullGoalComplete:false};write(path.join(root,'result.json'),result);return result;}catch(error){write(path.join(root,'failure.json'),{status:'FAIL',message:error.message,originalFailuresPreserved:true});throw error;}}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){try{const{root}=parseArgs(process.argv.slice(2)),r=await runPending(root);console.log(JSON.stringify({id:CASE_ID,status:r.status,checks:r.originalChecks,negativeFailedRows:r.negatives.map(r=>r.failedRows),hashRows:r.sourceHashes.length}));}catch(error){console.error(error.stack);process.exitCode=2;}}
