import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {MODULE,SHARED,CASE_ID,REPO,getSleepRecoveryUiAdapters,resolveSleepUiProfile} from './adapter.mjs';
import {allocateScratch} from '../fan-monitor-browser-consumer/scratch.mjs';
import {browserJobReceipt as sleepUiJobReceipt} from '../fan-monitor-browser-consumer/fixture-contract.mjs';
import {need,within,verifyOriginalReport} from './contract.mjs';
import {cleanupOwnedScratch} from './cleanup.mjs';
import {fixturePowerShellJobEnvironment as sleepUiJobEnvironment,displayOwnerDirectory,bootFixtureOutputFile} from '../../../boot_modes_fixture/harness.mjs';
const read=file=>JSON.parse(fs.readFileSync(file,'utf8')),write=(file,value)=>writeNew(file,JSON.stringify(value,null,2)+'\n'),sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const output=file=>bootFixtureOutputFile(path.dirname(file),path.basename(file));
const writeNew=(file,bytes)=>fs.writeFileSync(output(file),bytes,{flag:'wx'});
const copyNew=(from,to)=>fs.copyFileSync(from,output(to),fs.constants.COPYFILE_EXCL);
export function recordSleepUiFailure(root,error,scratchCleanup){
 try{write(path.join(root,'failure.json'),{status:'FAIL',message:error.message,originalFailuresPreserved:true,scratchCleanup});}
 catch(evidenceError){error.evidenceError=evidenceError;}
 return error;
}
export {sleepUiJobReceipt};
export function writeSleepUiJobEvidence(root,job,receipt){
 writeNew(path.join(root,'job.stdout.log'),job.stdout??'');writeNew(path.join(root,'job.stderr.log'),job.stderr??'');
 write(path.join(root,'owned-job.json'),receipt);
}
export function writePortableSleepUiProfile(root,spec,tool){
 const toolPath=path.join(root,'active-toolchain.json'),profilePath=path.join(root,'active-profile.json');
 const toolBytes=Buffer.from(JSON.stringify(tool,null,2)+'\n');
 const toolchainSha256=crypto.createHash('sha256').update(toolBytes).digest('hex');
 const profileBytes=Buffer.from(JSON.stringify({spec,toolchainSha256},null,2)+'\n');
 writeNew(toolPath,toolBytes);writeNew(profilePath,profileBytes);
 return [{path:toolPath,sha256:toolchainSha256},{path:profilePath,sha256:crypto.createHash('sha256').update(profileBytes).digest('hex')}];
}
export function sleepUiFrozenSourcePaths(spec,paths,{portable=false}={}){
 if(!portable)return new Set(paths);
 const required=new Set([
  ...spec.sources.filter(file=>file!==SHARED+'/toolchain-inputs.json'),
  ...['worker.mjs','worker.ps1','observe.cjs','contract.mjs'].map(file=>MODULE+'/'+file),
  'tools/boot_modes_fixture/harness.mjs',
 ]);
 const declared=new Set(paths);
 for(const file of required)need(declared.has(file),'SLEEP_UI_UNDECLARED_FROZEN_SOURCE: '+file);
 return required;
}
function freshEvidence(value){
 need(typeof value==='string'&&path.isAbsolute(value),'SLEEP_UI_FRESH_EXTERNAL_EVIDENCE');
 const root=displayOwnerDirectory(value);
 need(!within(REPO,root)&&!fs.lstatSync(root,{throwIfNoEntry:false}),'SLEEP_UI_FRESH_EXTERNAL_EVIDENCE');
 return root;
}
export function parseArgs(args){need(args.length===2&&args[0]==='--evidence-dir'&&typeof args[1]==='string'&&path.isAbsolute(args[1])&&!/[\0\r\n]/.test(args[1]),'SLEEP_UI_ARGUMENTS');return {root:freshEvidence(args[1])};}
export {sleepUiJobEnvironment};
export async function finishSleepUiScratch(scratch,root,{launchAttempted,jobReturned}){
 if(!scratch||!fs.lstatSync(scratch.root,{throwIfNoEntry:false}))return null;
 if(launchAttempted&&!jobReturned)return {cleaned:false,retainedForUnconfirmedJob:true,root:scratch.root};
 return cleanupOwnedScratch(scratch,root);
}
function walk(root){const files=[];function visit(dir){for(const row of fs.readdirSync(dir,{withFileTypes:true})){if(row.name==='node_modules')continue;need(!row.isSymbolicLink(),'SLEEP_UI_OUTPUT_REPARSE');const file=path.join(dir,row.name);if(row.isDirectory())visit(file);else if(row.isFile())files.push(file);else throw Error('SLEEP_UI_OUTPUT_TYPE');need(files.length<=400,'SLEEP_UI_OUTPUT_LIMIT');}}visit(root);return files.sort();}
export async function runSleepUi(root){
 root=freshEvidence(root);
 const profile=resolveSleepUiProfile(),{spec,boundary,tool,portable}=profile,[adapter]=getSleepRecoveryUiAdapters(REPO,{profile});
 need(!adapter.blockedReason,adapter.blockedReason);
 need(fs.realpathSync(process.execPath)===fs.realpathSync(tool.nodeExecutable),'SLEEP_UI_NODE_IDENTITY');
 for(const row of tool.files)need(sha(row.path)===row.sha256,'SLEEP_UI_TOOLCHAIN_IDENTITY');
 for(const row of boundary.reviewedSources)need(sha(path.join(REPO,row.path))===row.sha256,'SLEEP_UI_REVIEWED_SOURCE_CHANGED');
 const sources=adapter.evidenceInputs.map(relative=>{need(!path.isAbsolute(relative)&&!relative.split(/[\\/]/).includes('..'),'SLEEP_UI_SOURCE_PATH');const actual=fs.realpathSync(path.join(REPO,relative));need(within(fs.realpathSync(REPO),actual),'SLEEP_UI_SOURCE_ESCAPE');return {path:relative,sha256:sha(actual)};});
 const frozenPaths=sleepUiFrozenSourcePaths(spec,sources.map(row=>row.path),{portable});
 const parent=displayOwnerDirectory(path.dirname(root));fs.mkdirSync(parent,{recursive:true});
 freshEvidence(root);fs.mkdirSync(root);displayOwnerDirectory(root);
 let scratch,scratchCleanup,launchAttempted=false,jobReturned=false;
 try{
  scratch=allocateScratch(root);write(path.join(root,'scratch-allocation.json'),scratch);copyNew(path.join(scratch.root,'.ymcc-browser-owner.json'),path.join(root,'scratch-owner-marker.json'));need(sha(path.join(root,'scratch-owner-marker.json'))===scratch.markerSha256,'SLEEP_UI_SCRATCH_MARKER');
  for(const row of sources){if(!frozenPaths.has(row.path))continue;const to=path.join(root,'input-sources',row.path);fs.mkdirSync(displayOwnerDirectory(path.dirname(to)),{recursive:true});copyNew(path.join(REPO,row.path),to);need(sha(to)===row.sha256,'SLEEP_UI_SNAPSHOT_DRIFT');}
  const profilePins=portable?writePortableSleepUiProfile(root,spec,tool):[];
  const frozen=path.join(root,'input-sources',MODULE),argsFile=path.join(root,'job-arguments.json');write(argsFile,['-Node',tool.nodeExecutable,'-Worker',path.join(frozen,'worker.mjs'),'-Root',root]);
  const env=sleepUiJobEnvironment(scratch.root,portable?Object.fromEntries(Object.entries(process.env).filter(([key])=>!['APPDATA','LOCALAPPDATA','HOME','USERPROFILE'].includes(key.toUpperCase()))):process.env);
  if(portable)for(const key of ['APPDATA','LOCALAPPDATA','HOME','USERPROFILE'])env[key]=scratch.root;
  const terminalPath=output(path.join(root,'job-terminal.json'));
  const args=['-NoLogo','-NoProfile','-NonInteractive','-File',path.join(root,'input-sources/tools/ymcc_sim/global/host-process.ps1'),'-ScriptPath',path.join(frozen,'worker.ps1'),'-ArgumentsPath',argsFile,'-DeadlineReceiptPath',terminalPath];
  launchAttempted=true;
  const job=spawnSync(tool.powershellExecutable,args,{cwd:REPO,env,windowsHide:true,encoding:'utf8',timeout:100000,maxBuffer:4*1024*1024});
  let terminal,terminalReadError;
  try{terminal=read(output(terminalPath));}catch(error){terminalReadError=error.code??error.name;}
  const {completed,retired,receipt}=sleepUiJobReceipt(job,tool.powershellExecutable,args,terminal,terminalReadError);
  jobReturned=retired;
  writeSleepUiJobEvidence(root,job,receipt);
  need(completed,'SLEEP_UI_OWNED_JOB_INCOMPLETE');
  for(const row of profilePins)need(sha(row.path)===row.sha256,'SLEEP_UI_ACTIVE_PROFILE_CHANGED_DURING_RUN');
  const worker=read(path.join(root,'worker-result.json'));need(worker.status==='PASS'&&worker.passed===true&&worker.reviewedScriptAndBusinessAssertionsUnchanged===true&&worker.productChanges===0&&worker.physicalAcceptance===false,'SLEEP_UI_WORKER_INCOMPLETE');
  verifyOriginalReport(read(worker.positive.reportPath),spec);need(worker.positive.naturalOriginalEndpoint===true&&worker.positive.pageErrors===0&&worker.positive.pagesCreated===2&&worker.negative.line===spec.fault.expectedLine&&worker.negative.originalAssertionDetected===true&&worker.negative.compileSucceeded===true,'SLEEP_UI_WORKER_SCOPE');
  for(const row of sources)need(sha(path.join(REPO,row.path))===row.sha256&&(!frozenPaths.has(row.path)||sha(path.join(root,'input-sources',row.path))===row.sha256),'SLEEP_UI_SOURCE_CHANGED_DURING_RUN');
  for(const row of tool.files)need(sha(row.path)===row.sha256,'SLEEP_UI_TOOLCHAIN_CHANGED_DURING_RUN');
  scratchCleanup=await cleanupOwnedScratch(scratch,root);write(path.join(root,'scratch-cleanup.json'),scratchCleanup);
  const result={schemaVersion:1,id:CASE_ID,status:'PASS',passed:true,profile:portable?'portable-current':'historical',originalChecks:worker.positive.checks,originalAssertCallSites:spec.originalAssertCallSites,positive:worker.positive,negative:worker.negative,sourceHashes:[...sources,...walk(root).map(file=>({path:file,sha256:sha(file)}))],sourceChanges:[],compilerInputCount:spec.buildInputs.length,compiledProductInputs:spec.buildInputs.filter(file=>file.startsWith('src/')),executionScope:{reviewedScriptAndBusinessAssertionsUnchanged:true,fixtureSelectorsMaintained:true,priorOriginalFailurePreserved:true,nativeBridgeMocked:true,originalConsumerAndVuePage:true,standaloneComponent:true,settingsParentEntryVerified:false,privateSourceFault:true,compilerGraphIsNotAllBranchesExecution:true},inputConsumerStateFeedback:{input:'Original saved-off/fresh-default preference, native memory ACK/status events, held/rejected/ambiguous IPC and KeepAlive transitions',consumer:'Actual sleepRecovery.ts -> SleepRecoveryPanel.vue within standalone actual SteamRecoveryDiagnostics.vue and shared controls; current Settings does not mount recovery UI',state:'Authoritative preference/status, revision fencing, no duplicate or automatic repair, narrow handheld layout',feedback:`Complete ${worker.positive.checks} ordered cases, actual pageErrors0, original screenshots and compile-success stale-read assertion failure`},boundary:{ownedWindowsJob:true,existingBrowserControllerReused:true,privateBrowserProfile:true,shortScratchValidatedAndCleaned:true,onlyOwnedLoopbackOrigin:true,nativeRecoveryExecuted:false,realNativeBridge:false,realHost:false,installedApplication:false,userSettings:false,userMedia:false,steam:false,hardwareIo:false,operatingSystemSleep:false,physicalAcceptance:false,productChanges:0},remainingGaps:['Current Settings does not mount recovery UI by user decision; standalone PASS does not establish a product parent entry','UI memory settings/status behavior does not prove native recovery or OS sleep','No physical game input, Steam client or installed application acceptance','Full real-page gamepad navigation belongs to the existing separate release gate'],fullProductAcceptance:false,fullGoalComplete:false};
  write(path.join(root,'result.json'),result);return result;
 }catch(error){scratchCleanup??=error.scratchCleanup??null;try{scratchCleanup??=await finishSleepUiScratch(scratch,root,{launchAttempted,jobReturned});}catch(cleanupError){scratchCleanup={cleaned:false,error:cleanupError.message,root:scratch.root};}throw recordSleepUiFailure(root,error,scratchCleanup);}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){try{const {root}=parseArgs(process.argv.slice(2)),result=await runSleepUi(root);console.log(JSON.stringify({id:CASE_ID,status:result.status,checks:result.originalChecks,faultLine:result.negative.line,sourceHashes:result.sourceHashes.length}));}catch(error){console.error(error.stack);if(error.evidenceError)console.error('Failure receipt not written:',error.evidenceError.message);process.exitCode=2;}}
