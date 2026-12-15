import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';import {MODULE,REPO,CASE_ID,moduleSources,getFanMonitorBrowserAdapters} from './adapter.mjs';import {requireCurrentFanMonitorUpstream} from './upstream.mjs';import {allocateScratch,cleanupScratch} from './scratch.mjs';
const read=file=>JSON.parse(fs.readFileSync(file,'utf8')),write=(file,value)=>writeNew(file,JSON.stringify(value,null,2)+'\n'),sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),need=(value,code)=>{if(!value)throw Error(code);},inside=(root,file)=>{const relative=path.relative(root,file);return relative===''||(relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative));};
import {fixturePowerShellJobEnvironment as fanBrowserJobEnvironment,displayOwnerDirectory,bootFixtureOutputFile} from '../../../boot_modes_fixture/harness.mjs';
import {browserJobReceipt} from './fixture-contract.mjs';
const output=file=>bootFixtureOutputFile(path.dirname(file),path.basename(file));
const writeNew=(file,bytes)=>fs.writeFileSync(output(file),bytes,{flag:'wx'});
const copyNew=(from,to)=>fs.copyFileSync(from,output(to),fs.constants.COPYFILE_EXCL);
export function recordFanBrowserFailure(root,error,scratchCleanup){
 try{write(path.join(root,'failure.json'),{status:'FAIL',message:error.message,originalFailuresPreserved:true,scratchCleanup});}
 catch(evidenceError){error.evidenceError=evidenceError;}
 return error;
}
function freshEvidence(value){
 need(typeof value==='string'&&path.isAbsolute(value),'FAN_BROWSER_FRESH_EXTERNAL_EVIDENCE');
 const root=displayOwnerDirectory(value);
 need(!inside(REPO,root)&&!fs.lstatSync(root,{throwIfNoEntry:false}),'FAN_BROWSER_FRESH_EXTERNAL_EVIDENCE');
 return root;
}
export function parseArgs(args){need(args.length===2&&args[0]==='--evidence-dir'&&typeof args[1]==='string'&&path.isAbsolute(args[1])&&!/[\0\r\n]/.test(args[1]),'FAN_BROWSER_ARGUMENTS');return{root:freshEvidence(args[1])};}
export {fanBrowserJobEnvironment};
export function finishFanBrowserScratch(scratch,root,{jobLaunched,jobReturned}){
 if(!scratch||!fs.lstatSync(scratch.root,{throwIfNoEntry:false}))return null;
 return jobLaunched&&!jobReturned?{cleaned:false,retainedForUnconfirmedJob:true,root:scratch.root}:cleanupScratch(scratch,root);
}
export function collectFanBrowserArtifacts(paths,toolFiles){
 const artifacts=paths.map(file=>({path:file,sha256:sha(file)}));
 const hashes=new Map(artifacts.map(row=>[row.path,row.sha256]));
 for(const file of toolFiles)need(hashes.has(file.path)&&hashes.get(file.path)===file.sha256,'FAN_BROWSER_TOOLCHAIN_IDENTITY: '+file.path);
 return artifacts;
}
function walk(root){const files=[];function visit(dir){for(const row of fs.readdirSync(dir,{withFileTypes:true})){if(row.name==='node_modules'||row.name==='private-tmp')continue;const file=path.join(dir,row.name);need(!row.isSymbolicLink(),'FAN_BROWSER_OUTPUT_REPARSE');if(row.isDirectory())visit(file);else if(row.isFile())files.push(file);else throw Error('FAN_BROWSER_OUTPUT_TYPE');need(files.length<=500,'FAN_BROWSER_OUTPUT_LIMIT');}}visit(root);return files.sort();}
export function verifyWorker(raw,spec){need(raw?.passed===true&&raw.status==='PASS'&&raw.original?.status==='INCOMPATIBLE_SYNTHETIC_FPS_FIXTURE'&&raw.original.line===18&&raw.originalAssertionsRecoverable===true,'FAN_BROWSER_ORIGINAL_COMPATIBILITY');need(raw.positive?.checks===41&&raw.positive.naturalOriginalEndpoint===true&&JSON.stringify(raw.positive.caseNames)===JSON.stringify(spec.expectedCaseNames),'FAN_BROWSER_V2_INCOMPLETE');need(raw.negative?.line===spec.fault.expectedLine&&raw.negative.expectedCase===spec.fault.expectedCase&&raw.nativeBusinessReexecuted===false&&raw.physicalAcceptance===false&&raw.productChanges===0,'FAN_BROWSER_FAULT_OR_SCOPE');return{versionedRendererChecks:41,originalAssertCallSites:14};}
export async function runFanBrowser(root){root=freshEvidence(root);const spec=read(path.join(REPO,MODULE,'spec.json')),tool=read(path.join(REPO,MODULE,'toolchain-inputs.json')),upstream=read(path.join(REPO,MODULE,'upstream-current.json'));need(fs.realpathSync(process.execPath)===fs.realpathSync(tool.nodeExecutable),'FAN_BROWSER_NODE_IDENTITY');const upstreamBefore=requireCurrentFanMonitorUpstream(upstream,{repoRoot:REPO}),[adapter]=getFanMonitorBrowserAdapters();const sources=adapter.evidenceInputs.map(relative=>{need(typeof relative==='string'&&!path.isAbsolute(relative)&&!relative.split(/[\\/]/).includes('..'),'FAN_BROWSER_SOURCE_PATH');const actual=fs.realpathSync(path.join(REPO,relative));need(inside(fs.realpathSync(REPO),actual),'FAN_BROWSER_SOURCE_ESCAPE');return{path:relative,sha256:sha(actual)};}),artifacts=collectFanBrowserArtifacts(adapter.artifactInputs,tool.files);
 const parent=displayOwnerDirectory(path.dirname(root));fs.mkdirSync(parent,{recursive:true});
 freshEvidence(root);fs.mkdirSync(root);displayOwnerDirectory(root);
 let scratch,scratchCleanup,jobLaunched=false,jobReturned=false;
 try{
 scratch=allocateScratch(root);write(path.join(root,'scratch-allocation.json'),scratch);copyNew(path.join(scratch.root,'.ymcc-browser-owner.json'),path.join(root,'scratch-owner-marker.json'));need(sha(path.join(root,'scratch-owner-marker.json'))===scratch.markerSha256,'FAN_BROWSER_SCRATCH_MARKER_COPY');
 for(const row of sources){const to=path.join(root,'input-sources',row.path);fs.mkdirSync(displayOwnerDirectory(path.dirname(to)),{recursive:true});copyNew(path.join(REPO,row.path),to);need(sha(to)===row.sha256,'FAN_BROWSER_SNAPSHOT_DRIFT');}copyNew(upstream.payload,path.join(root,'upstream-payload.json'));need(sha(path.join(root,'upstream-payload.json'))===upstream.payloadSha256,'FAN_BROWSER_UPSTREAM_PAYLOAD_DRIFT');write(path.join(root,'upstream-before.json'),upstreamBefore);
 const frozenModule=path.join(root,'input-sources',MODULE),argsFile=path.join(root,'job-arguments.json');write(argsFile,['-Node',tool.nodeExecutable,'-Worker',path.join(frozenModule,'worker.mjs'),'-Root',root]);
 const terminalPath=output(path.join(root,'job-terminal.json'));
 const args=['-NoLogo','-NoProfile','-NonInteractive','-File',path.join(root,'input-sources/tools/ymcc_sim/global/host-process.ps1'),'-ScriptPath',path.join(frozenModule,'worker.ps1'),'-ArgumentsPath',argsFile,'-DeadlineReceiptPath',terminalPath],env=fanBrowserJobEnvironment(scratch.root);
 jobLaunched=true;
 const job=spawnSync(tool.powershellExecutable,args,{cwd:REPO,env,windowsHide:true,encoding:'utf8',timeout:100000,maxBuffer:4*1024*1024});
 let terminal,terminalReadError;
 try{terminal=read(output(terminalPath));}catch(error){terminalReadError=error.code??error.name;}
 const {retired,completed,receipt}=browserJobReceipt(job,tool.powershellExecutable,args,terminal,terminalReadError);
 jobReturned=retired;
 writeNew(path.join(root,'job.stdout.log'),job.stdout??'');writeNew(path.join(root,'job.stderr.log'),job.stderr??'');write(path.join(root,'owned-job.json'),receipt);
 need(completed,'FAN_BROWSER_OWNED_JOB_NOT_COMPLETE');
 const worker=read(path.join(root,'worker-result.json')),counts=verifyWorker(worker,spec);for(const row of sources)need(sha(path.join(REPO,row.path))===row.sha256&&sha(path.join(root,'input-sources',row.path))===row.sha256,'FAN_BROWSER_SOURCE_CHANGED_DURING_RUN');for(const row of artifacts)need(sha(row.path)===row.sha256,'FAN_BROWSER_ARTIFACT_CHANGED_DURING_RUN');const upstreamAfter=requireCurrentFanMonitorUpstream(upstream,{repoRoot:REPO});write(path.join(root,'upstream-after.json'),upstreamAfter);scratchCleanup=cleanupScratch(scratch,root);write(path.join(root,'scratch-cleanup.json'),scratchCleanup);
 const result={schemaVersion:1,id:CASE_ID,status:'PASS',passed:true,...counts,workerResult:path.join(root,'worker-result.json'),upstreamBinding:upstream,sourceHashes:[...sources,...walk(root).map(file=>({path:file,sha256:sha(file)}))],sourceChanges:[],executedProductModules:spec.buildInputs.filter(file=>file.startsWith('src/')),executionScope:{originalIncompatibleFixtureFailureRetained:true,originalAssertionsRecoverable:true,syntheticFpsProofs:true,twoRendererInstancesInOneDocument:true,legacyLayoutAliases:{corner:'capsule',bar:'cinema',capsule:'capsule'},distinctModernLayouts:2,nativeBusinessReexecuted:false},inputConsumerStateFeedback:{input:'Exact current fifth native21 payload bytes plus explicit synthetic qualified FPS observations',consumer:'Actual production monitorData -> HUD state/freshness -> shared Vue renderer/components',state:'Original width/layout alias/scale/zero/invalid/expiry/dispose assertions',feedback:'41 named v2 checks and targeted private-source renderer assertion failure'},boundary:{ownedWindowsJob:true,privateBrowserProfile:true,shortScratchValidatedAndCleaned:true,onlyOwnedLoopbackOrigin:true,realNativeWindow:false,installedApplication:false,hardwareIo:false,productChanges:0,physicalAcceptance:false,fullProductAcceptance:false},remainingGaps:['Same-document two renderer instances do not prove native desktop/Steam windows','Three legacy layout names exercise two distinct modern layouts','No actual game FPS, installed process, physical fan or full navigation acceptance'],fullGoalComplete:false};write(path.join(root,'result.json'),result);return result;
 }catch(error){scratchCleanup??=error.scratchCleanup??null;try{scratchCleanup??=finishFanBrowserScratch(scratch,root,{jobLaunched,jobReturned});}catch(cleanupError){scratchCleanup={cleaned:false,error:cleanupError.message,root:scratch.root};}throw recordFanBrowserFailure(root,error,scratchCleanup);}}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){try{const{root}=parseArgs(process.argv.slice(2)),result=await runFanBrowser(root);console.log(JSON.stringify({id:CASE_ID,status:result.status,checks:result.versionedRendererChecks,sourceHashes:result.sourceHashes.length}));}catch(error){console.error(error.stack);if(error.evidenceError)console.error('Failure receipt not written:',error.evidenceError.message);process.exitCode=2;}}
