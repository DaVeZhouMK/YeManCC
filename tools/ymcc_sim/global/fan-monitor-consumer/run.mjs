import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';import {MODULE,REPO,CASE_ID,moduleSources} from './adapter.mjs';
import {createFixtureCaseScratch,displayOwnerDirectory,fixturePowerShellJobEnvironment as fanMonitorJobEnvironment} from '../../../boot_modes_fixture/harness.mjs';
export {fanMonitorJobEnvironment};
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),read=file=>JSON.parse(fs.readFileSync(file,'utf8')),write=(file,value)=>fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n'),need=(value,code)=>{if(!value)throw Error(code);};
const inside=(root,file)=>{const relative=path.relative(root,file);return relative===''||(relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative));};
function freshEvidence(value){
 need(typeof value==='string'&&path.isAbsolute(value),'FAN_MONITOR_FRESH_EXTERNAL_EVIDENCE');
 const root=displayOwnerDirectory(value);
 need(!inside(REPO,root)&&!fs.lstatSync(root,{throwIfNoEntry:false}),'FAN_MONITOR_FRESH_EXTERNAL_EVIDENCE');
 return root;
}
export function parseArgs(args){need(args.length===2&&args[0]==='--evidence-dir'&&typeof args[1]==='string'&&path.isAbsolute(args[1])&&!/[\0\r\n]/.test(args[1]),'FAN_MONITOR_ARGUMENTS');return{root:freshEvidence(args[1])};}
function walk(root){const files=[];function visit(dir){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){if(entry.name==='node_modules')continue;const file=path.join(dir,entry.name);need(!entry.isSymbolicLink(),'FAN_MONITOR_OUTPUT_REPARSE');if(entry.isDirectory())visit(file);else if(entry.isFile())files.push(file);else throw Error('FAN_MONITOR_OUTPUT_TYPE');need(files.length<=500,'FAN_MONITOR_OUTPUT_LIMIT');}}visit(root);return files.sort();}
export function verifyWorker(raw,spec){need(raw?.passed===true&&raw.status==='PASS'&&raw.originalNative?.checks===21&&raw.originalNative.concurrentBoundedReads===100000&&JSON.stringify(raw.originalNative.caseNames)===JSON.stringify(spec.nativeCaseNames),'FAN_MONITOR_NATIVE_INCOMPLETE');need(raw.originalFrontend?.status==='INCOMPATIBLE_METADATA_40_VS_39'&&raw.originalFrontend.passed===false&&raw.newContract?.checks===32&&raw.newContract.originalAssertionsRecoverable===true&&raw.newContract.approvedDetailedFields===39&&raw.newContract.metadataControls===4&&JSON.stringify(raw.newContract.caseNames)===JSON.stringify(spec.newContractCaseNames),'FAN_MONITOR_VERSIONED_CONTRACT_INCOMPLETE');need(raw.negative?.expectedCase===spec.fault.expectedCase&&raw.negative.exitCode===1&&raw.scope?.productChanges===0&&raw.scope.hardwareIo===false&&raw.scope.physicalAcceptance===false,'FAN_MONITOR_SCOPE_OR_FAULT');return{nativeChecks:21,newVersionedContractChecks:32,metadataControls:4};}
export async function runFanMonitor(root){root=freshEvidence(root);const spec=read(path.join(REPO,MODULE,'spec.json')),tool=read(path.join(REPO,MODULE,'toolchain-inputs.json'));need(fs.realpathSync(process.execPath)===fs.realpathSync(tool.nodeExecutable),'FAN_MONITOR_NODE_IDENTITY');for(const file of tool.files)need(hash(file.path)===file.sha256,'FAN_MONITOR_TOOLCHAIN_IDENTITY');const sources=[...new Set([...moduleSources(),...spec.sources])].map(relative=>{need(typeof relative==='string'&&!path.isAbsolute(relative)&&!relative.split(/[\\/]/).includes('..'),'FAN_MONITOR_SOURCE_PATH');const file=fs.realpathSync(path.join(REPO,relative));need(inside(fs.realpathSync(REPO),file),'FAN_MONITOR_SOURCE_ESCAPE');return{path:relative,sha256:hash(file)};});freshEvidence(root);fs.mkdirSync(root);displayOwnerDirectory(root);for(const row of sources){const file=path.join(root,'input-sources',row.path);fs.mkdirSync(path.dirname(file),{recursive:true});fs.copyFileSync(path.join(REPO,row.path),file);need(hash(file)===row.sha256,'FAN_MONITOR_SNAPSHOT_CHANGED');}
 try{const argsFile=path.join(root,'job-arguments.json'),frozenModule=path.join(root,'input-sources',MODULE);write(argsFile,['-Node',tool.nodeExecutable,'-Worker',path.join(frozenModule,'worker.mjs'),'-Root',root]);const argv=['-NoLogo','-NoProfile','-NonInteractive','-File',path.join(root,'input-sources/tools/ymcc_sim/global/host-process.ps1'),'-ScriptPath',path.join(frozenModule,'worker.ps1'),'-ArgumentsPath',argsFile],env=fanMonitorJobEnvironment(root);const job=spawnSync(tool.native.pwsh,argv,{cwd:REPO,env,windowsHide:true,encoding:'utf8',timeout:100000,maxBuffer:2*1024*1024});fs.writeFileSync(path.join(root,'job.stdout.log'),job.stdout??'');fs.writeFileSync(path.join(root,'job.stderr.log'),job.stderr??'');need(job.status===0&&!job.signal&&!job.error&&(job.stdout??'').includes('YMCC_SIM_OWNED_JOB childPid='),'FAN_MONITOR_OWNED_JOB_NOT_COMPLETE');const worker=read(path.join(root,'worker-result.json')),counts=verifyWorker(worker,spec);
 for(const row of sources){
  need(hash(path.join(REPO,row.path))===row.sha256,'FAN_MONITOR_SOURCE_CHANGED_DURING_RUN: '+row.path);
  need(hash(path.join(root,'input-sources',row.path))===row.sha256,'FAN_MONITOR_SNAPSHOT_CHANGED: '+row.path);
 }
 for(const file of tool.files)need(hash(file.path)===file.sha256,'FAN_MONITOR_TOOLCHAIN_CHANGED_DURING_RUN');const result={schemaVersion:1,id:CASE_ID,status:'PASS',passed:true,...counts,originalFrontendCompatibility:'INCOMPATIBLE_METADATA_40_VS_39; expected original FAIL retained, not upgraded',newContract:'Separate v2 full metric/preset vector contract; original behavior assertions recoverable',workerResult:path.join(root,'worker-result.json'),sourceHashes:[...sources,...walk(root).map(file=>({path:file,sha256:hash(file)}))],sourceChanges:[],executedProductModules:spec.buildInputs.filter(file=>file.startsWith('src/')),executedNativeRegions:['Complete native/monitor_fan_receipt.h Cache and isMutation','Exact extracted NativeMonitorHw and nativeMonitorTopPayloadText; original inert self-test main'],inputConsumerStateFeedback:{input:'Original native synthetic authenticated receipts, invalid fields and AC/sleep epoch retirement',consumer:'Actual native passive cache/serializer -> real monitorData/HUD protocols/freshness',state:'Original zero/late/invalid/missing/independent expiry/stop-floor assertions',feedback:'Original native21, separately versioned frontend32 and specific private-source assertion failure'},compatibility:{originalScriptUnchanged:true,originalMetadataIncompatible:true,approvedMetadataVersion:2,cpuGpu:'Metadata only; no consumer/provider change; no new HC CPU call or GPU feature'},boundary:{ownedWindowsJob:true,originalProductMainExecuted:false,realHardwareIo:false,installedPayloadAcceptance:false,productChanges:0,physicalAcceptance:false,fullProductAcceptance:false},remainingGaps:['Not actual fan RPM/firmware acknowledgement','No installed app/Host/real native monitor loop or OS sleep','Original frontend metadata contract remains incompatible; new v2 explicitly separate'],fullGoalComplete:false};write(path.join(root,'result.json'),result);return result;
 }catch(error){write(path.join(root,'failure.json'),{status:'FAIL',message:error.message,originalFailuresPreserved:true});throw error;}}
async function replayFanMonitor() {
 const tool = read(path.join(REPO, MODULE, 'toolchain-inputs.json'));
 const scratch = createFixtureCaseScratch();
 const root = path.join(scratch.root, 'fan-monitor');
 try {
  return await runFanMonitor(root);
 } catch (error) {
  const failure = path.join(root, 'worker-failure.json');
  if (fs.existsSync(failure)) console.error(read(failure).message);
  throw error;
 } finally {
  // The two mirrors link to the compiler installation. Never traverse it.
  for (const stage of ['positive', 'negative-fan-proof']) {
   const parent = path.join(root, stage, 'source-repo', 'node_modules');
   const link = path.join(parent, 'esbuild');
   if (!fs.existsSync(parent)) continue;
   displayOwnerDirectory(parent);
   const entry = fs.lstatSync(link, {throwIfNoEntry:false});
   if (!entry) continue;
   need(entry.isSymbolicLink() &&
     !path.relative(fs.realpathSync.native(tool.esbuildPackageRoot), fs.realpathSync.native(link)),
     'FAN_MONITOR_UNEXPECTED_COMPILER_LINK');
   fs.unlinkSync(link);
  }
  scratch.remove();
  need(!fs.existsSync(scratch.root), 'FAN_MONITOR_REPLAY_CLEANUP');
  console.log('YMCC_FIXTURE_CLEANUP_OK: ' + scratch.root);
 }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
 try {
  const args = process.argv.slice(2);
  const result = args.length === 1 && args[0] === '--replay'
   ? await replayFanMonitor()
   : await runFanMonitor(parseArgs(args).root);
  console.log(JSON.stringify({id:CASE_ID, status:result.status, native:result.nativeChecks,
   newContract:result.newVersionedContractChecks, sourceHashes:result.sourceHashes.length}));
 } catch (error) {
  console.error(error.stack);
  process.exitCode = 2;
 }
}
