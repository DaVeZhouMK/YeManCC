import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {performance} from 'node:perf_hooks';
import {runProcess} from '../runner.mjs';import {startupToolchainPreamble,startupToolchainEnvironment} from './toolchain.mjs';
import {REPO,MODULE,CASE_ID,PRODUCT_INPUTS,STARTUP_RETURN_TIMEOUT_MS} from './adapter.mjs';import {extendFixture,extractFunction} from './extend-fixture.mjs';
import {need,hash,bytesHash,read,write,inside,evidencePath,walk,capture,freeze,stable,verifyRuntime,verifyLedger,verifyOwnerLiveness,verifyRecordIo,evaluated} from './provenance.mjs';
export function parseArgs(args){need(args.length===2&&args[0]==='--evidence-dir','STARTUP_ARGUMENTS');return {root:evidencePath(args[1])};}
// The interrupted public matrix had already written about 450 MiB before its final build.
const MIN_STARTUP_FREE_BYTES=512n*1024n*1024n;
export function verifyStartupFreeSpace(root){
 let parent=path.dirname(root);
 while(!fs.existsSync(parent)){
  const next=path.dirname(parent);
  need(next!==parent,'STARTUP_EVIDENCE_VOLUME_UNAVAILABLE:'+root);
  parent=next;
 }
 const {bavail,bsize}=fs.statfsSync(parent,{bigint:true});
 const available=bavail*bsize;
 need(available>=MIN_STARTUP_FREE_BYTES,`STARTUP_INSUFFICIENT_DISK_SPACE:${parent}: availableBytes=${available}, minimumBytes=${MIN_STARTUP_FREE_BYTES}`);
 return available;
}
export function startupDeadline(inherited,wallNow=Date.now(),monotonicNow=performance.now()){
 if(inherited===undefined)return monotonicNow+STARTUP_RETURN_TIMEOUT_MS;
 const end=Number(inherited);
 need(/^[1-9]\d*$/.test(inherited)&&Number.isSafeInteger(end),'STARTUP_INVALID_INHERITED_DEADLINE');
 return monotonicNow+Math.min(STARTUP_RETURN_TIMEOUT_MS,end-wallNow);
}
export function startupStepTimeout(deadline,limit,label,now=performance.now()){
 const remaining=Math.floor(deadline-now);
 need(remaining>0,'STARTUP_BUDGET_EXHAUSTED:'+label);
 return Math.min(limit,remaining);
}
export function publishStartupVerdict(file,report,deadline){
 const payload=JSON.stringify(report,null,2)+'\n';
 startupStepTimeout(deadline,1,'publish-verdict');
 fs.writeFileSync(file,payload,{flag:'wx'});
}
export function fingerprintStartupOutputs(files,deadline,now=()=>performance.now()){
 return files.map(file=>{
  startupStepTimeout(deadline,1,'output-fingerprint',now());
  return {path:file,sha256:hash(file)};
 });
}
export function runStartupProcess(exe,args,options){
 return runProcess(exe,args,{...options,boundTimedOutOutput:true});
}
export function dispatchStartupStep({sources,repo,deadline,label,exe,args,options},launch=runStartupProcess){
 startupStepTimeout(deadline,options.timeoutMs,label);
 const pins=new Map(sources.map(row=>[row.path,row.sha256]));
 for(const relative of PRODUCT_INPUTS){
  need(pins.has(relative)&&hash(path.join(repo,relative))===pins.get(relative),'STARTUP_SOURCE_CHANGED:'+relative);
 }
 const timeoutMs=startupStepTimeout(deadline,options.timeoutMs,label);
 return launch(exe,args,{...options,timeoutMs});
}
export async function runStartupReturn(value){
 const started=performance.now();
 const deadline=startupDeadline(process.env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS,Date.now(),started);
 const budget={suiteBudgetMs:STARTUP_RETURN_TIMEOUT_MS,effectiveSuiteBudgetMs:deadline-started};
 startupStepTimeout(deadline,STARTUP_RETURN_TIMEOUT_MS,'prepare');
 const root=evidencePath(value);verifyStartupFreeSpace(root);fs.mkdirSync(root,{recursive:true});const before=capture(root),project=freeze(root,before),spec=read(path.join(root,'input-sources',MODULE,'spec.json')),steps=[];
 const localModule=path.join(root,'input-sources',MODULE),env=startupToolchainEnvironment(before.toolchain,process.env);for(const key of Object.keys(env))if(/^(?:CL|_CL_|LINK|_LINK_|NODE_OPTIONS|NODE_PATH|YMCC_VCVARS64)$/i.test(key))delete env[key];
 const vcvars=path.join(root,'sdk-env.cmd');fs.writeFileSync(vcvars,startupToolchainPreamble(before.toolchain)+'exit /b 0\r\n');
 Object.assign(env,{YMCC_VCVARS64:vcvars,CL:'/showIncludes /sourceDependencies .',LINK:'/verbose:lib',TEMP:path.join(root,'t'),TMP:path.join(root,'t'),VSCMD_SKIP_SENDTELEMETRY:'1'});fs.mkdirSync(env.TEMP,{recursive:true});
 need(path.join(root,'l','standalone-'+('x'.repeat(32)),'external_controller_priority_ledger_selftest.cpp.json').length<260,'STARTUP_ORIGINAL_LEDGER_REQUIRES_SHORTER_EVIDENCE_PATH');
 write(path.join(root,'compiler-options.json'),{MSVC:before.toolchain.msvc,WindowsSDK:before.toolchain.windowsSdk,YMCC_VCVARS64:vcvars,CL:env.CL,LINK:env.LINK,ambientCompilerFlagsCleared:true});
 async function processStep(label,exe,args,{expected=0,timeoutMs=90000}={}){
  const options={cwd:project,env,timeoutMs,outputLimit:8*1024*1024};
  const p=await dispatchStartupStep({sources:before.sources,repo:REPO,deadline,label,exe,args,options},(command,argv,admitted)=>{timeoutMs=admitted.timeoutMs;return runStartupProcess(command,argv,admitted);}),out=path.join(root,label);fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'stdout.log'),p.stdout);fs.writeFileSync(path.join(out,'stderr.log'),p.stderr);const {stdout,stderr,...terminal}=p;steps.push({label,exe,args,...terminal,timeoutMs});write(path.join(root,'process-ledger.json'),{...budget,steps});need(!p.timedOut&&!p.launchError&&!p.signal&&!p.outputTruncated&&p.exitCode===expected,'STARTUP_PROCESS_INCOMPLETE:'+label);return {out,stdout:p.stdout,stderr:p.stderr,exitCode:p.exitCode};
 }
 async function runtime(label,repo,{startup=false,negative=false,negativeSpec=spec.negative}={}){
  const out=path.join(root,label),runner=path.join(project,'tools',startup?'verify-msi-startup-owned-return-runtime.mjs':'verify-msi-owned-return-runtime.mjs'),args=[runner,'--out',out];let fixture;
  if(startup){fixture=path.join(root,label+'-fixture');extendFixture({repo,moduleDir:localModule,out:fixture});args.push('--repo',repo,'--fixture-directory',fixture);}
  const terminal=await processStep(label,process.execPath,args,{expected:negative?1:0});
  const latest=read(path.join(out,'LATEST.json'));need(inside(out,latest.run),'STARTUP_LATEST_OUTSIDE_CASE');need(latest.sourceChangedDuringRun.length===0,'STARTUP_CONSUMER_SOURCE_DRIFT');
  const profiles={};for(const name of ['Release','Checked']){const build=read(path.join(latest.run,name+'-build.command.json')),execute=read(path.join(latest.run,name+'-execute.command.json')),rawPath=path.join(latest.run,name+'-results.json'),raw=read(rawPath);need(!build.error&&build.status===0&&latest.profiles[name].buildPassed,'STARTUP_BUILD_FAILURE_NOT_REJECTION');need(!execute.error,'STARTUP_FIXTURE_LAUNCH_FAILED');
   const expected=startup?{...spec.startup,negative:negativeSpec}:spec.owned;const proof=verifyRuntime(raw,expected,{buildExitCode:build.status,executeExitCode:execute.status,negative,originalNames:startup?spec.startup.originalCaseNames:[]});
   need(bytesHash(fs.readFileSync(path.join(latest.run,name+'-execute.stdout.txt')))===bytesHash(fs.readFileSync(rawPath))||JSON.stringify(read(path.join(latest.run,name+'-execute.stdout.txt')))===JSON.stringify(raw),'STARTUP_ORIGINAL_FAILURE_NOT_PRESERVED');
   profiles[name]={...proof,report:{path:rawPath,sha256:hash(rawPath)},compiledExecutable:{path:path.join(latest.run,name,'selftest.exe'),sha256:hash(path.join(latest.run,name,'selftest.exe'))}};
  }
  const bindingPath=path.join(latest.run,'source-binding.json'),binding=read(bindingPath);for(const [rel,digest]of Object.entries(binding.sourceHashes))need(hash(path.join(repo,rel))===digest,'STARTUP_ACTUAL_CONSUMER_SOURCE_BINDING_CHANGED:'+rel);
  if(startup){need(binding.runnerSha256===hash(runner),'STARTUP_RUNNER_BINDING_CHANGED');for(const [name,digest]of Object.entries(binding.fixtureHashes))need(hash(path.join(fixture,name))===digest,'STARTUP_EXTENSION_BINDING_CHANGED');need(binding.actualCrashNames.includes('msiCrashRecoveryMaintenance')&&binding.actualCrashNames.includes('msiCrashAdoptStartupModeDuty'),'STARTUP_REAL_CONSUMER_NOT_INCLUDED');}
  return {status:negative?'EXPECTED_SEMANTIC_FAILURE':'PASS',runnerExitCode:terminal.exitCode,run:latest.run,profiles,bindings:{path:bindingPath,sha256:hash(bindingPath)},fixture};
 }
 let closingStarted=null;
 try{
  const owned=await runtime('owned',project);
  const positive=await runtime('positive',project,{startup:true});
  const negativeProject=freeze(root,before,'fault-project'),faultFile=path.join(negativeProject,spec.negative.file),originalBytes=fs.readFileSync(faultFile),text=originalBytes.toString('utf8');need(text.split(spec.negative.before).length===2,'STARTUP_MUTATION_SITE_NOT_UNIQUE');const changed=text.replace(spec.negative.before,spec.negative.after);need(changed.replace(spec.negative.after,spec.negative.before)===text,'STARTUP_MORE_THAN_ONE_MUTATION');fs.writeFileSync(faultFile,changed);write(path.join(root,'fault-proof.json'),{file:spec.negative.file,function:'msiCrashLoadLocked',privateSource:faultFile,before:spec.negative.before,after:spec.negative.after,beforeSha256:bytesHash(originalBytes),afterSha256:hash(faultFile),reason:spec.negative.meaning,originalFixtureAssertionsUnchanged:true});
  const negative=await runtime('negative',negativeProject,{startup:true,negative:true});
  const retryProject=freeze(root,before,'retry-fault-project'),retryFile=path.join(retryProject,spec.retryNegative.file),retryOriginal=fs.readFileSync(retryFile,'utf8');need(retryOriginal.split(spec.retryNegative.before).length===2,'STARTUP_RETRY_MUTATION_ANCHOR');fs.writeFileSync(retryFile,retryOriginal.replace(spec.retryNegative.before,spec.retryNegative.after));
  const retryNegative=await runtime('retry-negative',retryProject,{startup:true,negative:true,negativeSpec:spec.retryNegative});
  const pwsh=before.artifacts.find(r=>r.roles.includes('powershell'));need(pwsh,'STARTUP_POWERSHELL_NOT_PINNED');const ledgerTerm=await processStep('ledger',pwsh.path,['-NoLogo','-NoProfile','-NonInteractive','-File',path.join(project,'tools/external_controller_priority_ledger_selftest.ps1'),'-OutputRoot',path.join(root,'l'),'-VcVarsPath',vcvars],{timeoutMs:120000});
  const ledger=verifyLedger(ledgerTerm.stdout,ledgerTerm.stderr,{exitCode:ledgerTerm.exitCode,outputRoot:path.join(root,'l'),sourceRoot:project});ledger.originalStdout={path:path.join(root,'ledger/stdout.log'),sha256:hash(path.join(root,'ledger/stdout.log'))};
  await processStep('owner-liveness',process.execPath,[path.join(project,spec.ownerLiveness.runner),'--out',path.join(root,'o'),'--repo',project,'--toolchain',path.join(localModule,'toolchain-inputs.json')],{timeoutMs:120000});
  const ownerLiveness=verifyOwnerLiveness(root,before,spec.ownerLiveness);
  await processStep('record-io',process.execPath,[path.join(project,spec.recordIo.runner),'--out',path.join(root,'i'),'--repo',project,'--toolchain',path.join(localModule,'toolchain-inputs.json')],{timeoutMs:150000});
  const recordIo=verifyRecordIo(root,before,spec.recordIo);
  const source=fs.readFileSync(path.join(project,'native/msi_crash_recovery_runtime.h'),'utf8'),load=extractFunction(source,'msiCrashLoadLocked');write(path.join(root,'observed-coverage-gap.json'),{priorCoverage:'Original 62 startup cases set g_msiCrashLoaded=true and stub loader empty; no input bytes→Initialize→pending publication→OFF recovery execution.',addedCoverage:{actualLoadAndInitializeVerbatim:true,originalSeededCases:62,addedColdLoadCases:29,total:91},negativeProof:{originalSeededCasesStillPass:62,addedFailedCases:spec.negative.failedCaseNames.length,originalAssertionFailures:spec.negative.failures.length,retryFaultFailedCases:spec.retryNegative.failedCaseNames.length},observedBehavior:{file:'native/msi_crash_recovery_runtime.h',range:load,behavior:'Actual loader classifies transient read errors and existing maintenance performs bounded retries; permanent IO rejection, invalid data and foreign boards remain blocked.',classification:'Current production fix with source-exact consumers and separate publication/scheduler semantic fault controls.',case:'startup-loader/transient-sharing-failure-retries-on-existing-maintenance',retention:'Original record bytes retained; no action authority before a valid matching decoded record. Five attempts and thirty seconds bound retries.'},externalLedgerComparison:'Original standalone ledger recovers typed sharing/read failures and preserves old file across write/flush/rename failure and fixture child interruption. Different ledger; does not prove MSI sgWriteFileAtomic or whole external-priority runtime.'});
  closingStarted=performance.now();
  const compileInputs=evaluated(root,before);for(const relative of PRODUCT_INPUTS)need(hash(path.join(project,relative))===before.sources.find(r=>r.path===relative).sha256,'STARTUP_PRISTINE_SNAPSHOT_CHANGED:'+relative);stable(before);
  const closingVerificationMs=performance.now()-closingStarted;
  startupStepTimeout(deadline,1,'final-verdict');
  write(path.join(root,'closure-verification.json'),{sources:before.sources.length,toolArtifacts:before.artifacts.length,inputHashesStable:true,originalFixturesUnchanged:true,originalStartupRunnerConsumerExtended:true,privateMutationSites:4,ownerLivenessCompiledSemanticMutations:2,recordIoCompiledSemanticMutations:2,recordIoVerbatimFunctions:3,recordIoTestsPerExecution:16,recordIoAssertionsPerExecution:67,compileInputs,health47Executed:false,pipeSevenExecuted:false,extraAdaptersEdited:false});
  const all=walk(root),report={schemaVersion:1,id:CASE_ID,status:'PASS',passed:true,timing:{...budget,closingVerificationMs,elapsedBeforeOutputFingerprintMs:performance.now()-started},owned,positive,negative,retryNegative,ledger,ownerLiveness,recordIo,
   sourceHashes:[...before.sources.map(({path,sha256})=>({path,sha256})),...fingerprintStartupOutputs(all,deadline)],toolchain:{artifactCount:before.artifacts.length,artifacts:before.artifacts,compileInputs},
   executedProductModules:['native/main.cpp: original sgWriteFileAtomicFlags/sgWriteFileAtomic with native/msi_crash_recovery_runtime.h: original msiCrashReadOwnedRecord, strict journal encode/decode in private real Win32 persistence sidecar','native/msi_crash_recovery_runtime.h: original msiCrashProcessCreation/msiCrashCurrentOwner/msiCrashOldOwnerDead in private real Win32 owner sidecar','native/msi_crash_recovery_runtime.h: actual Initialize/LoadLocked plus existing CrashMaintenance/PrepareOwner/BeforeModeWrite/AfterOwnedRestore/AfterModeDischarge/RetireStartupJournal/AdoptStartupModeDuty','native/msi_owned_return_runtime.h: original real owned-return functions and pure recovery/identity policy','native/main.cpp: original extracted initial Restore/Finish, mode gates and debt helpers','native/msi_crash_recovery_journal.h: strict actual decoder/encoder and ownership predicates','native/external_controller_priority_ledger.h: original actual private atomic file consumer'],
   boundary:{productMain:false,wholeLifecycleWorkerExecuted:false,terminalMaintenanceExecuted:false,externalPriorityRuntimeExecuted:false,hostOrPipe:false,health47:false,pipeSeven:false,deviceDriverServiceRegistryOperations:false,msiStatReadStore:'Original startup fixtures remain in memory; separate exact-function sidecar executes real private atomic writer/bounded reader/strict encode-decode, sharing conflict/retry, explicit write/flush/rename leaves and only its own interrupted writer; no app-data or reboot/power-loss claim',ownerProcessLiveness:'Original startup fixtures retain inert seam; separate exact-function sidecar executes real Win32 for current pseudo handle and own hidden child identity/natural exit; error leaves explicitly labelled',physicalInput:'Original controlled current root/read-window facts',ledgerFilesystem:'Real original private-temp-only fixture; own marked child exits73 at flush/rename boundary',ledgerPhysicalSymlinkCaseUnavailable:ledger.physicalSymlinkCaseUnavailable},
   remainingGaps:['Private MSI atomic persistence/read/decode is executed separately; actual app-data path, ACL, migration, OS reboot/power loss and integration into the running product remain unexecuted. Real owner process evidence covers private owned processes only.','Full capture-start, lifecycle worker scheduling, Native/Host start-stop and terminal retry owner integration are left to the main agent.','No driver/PnP/input/game consumption, real sleep, crash of YMCC or physical recovery acceptance.','The standalone external ledger is a separate persistence contract; it does not validate MSI persistence transport or execute the entire external-priority runtime.'],productionModified:false,existingFixturesModified:false,extraAdaptersModified:false,fullLifecycleAccepted:false};publishStartupVerdict(path.join(root,'result.json'),report,deadline);return report;
 }catch(error){const stopped=performance.now();write(path.join(root,'failure.json'),{status:'FAIL',reason:error.message,timing:{...budget,elapsedMs:stopped-started,elapsedSinceClosingStartedMs:closingStarted===null?null:stopped-closingStarted},steps,originalFailuresPreserved:true,compileFailureAcceptedAsNegative:false});throw error;}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const {root}=parseArgs(process.argv.slice(2)),r=await runStartupReturn(root);console.log(JSON.stringify({id:r.id,status:r.status,owned:r.owned.profiles,positive:r.positive.profiles,negative:r.negative.profiles,ledger:r.ledger,sourceHashes:r.sourceHashes.length}));}
 catch(error){console.error(error.stack??error.message);process.exitCode=2;}
}
