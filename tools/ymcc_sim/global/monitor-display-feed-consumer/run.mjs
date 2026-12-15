import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {MODULE,REPO,CASE_ID,moduleSources} from './adapter.mjs';
import {displayOwnerDirectory,fixturePowerShellJobEnvironment as displayFeedJobEnvironment} from '../../../boot_modes_fixture/harness.mjs';
export {displayFeedJobEnvironment};
const need=(value,code)=>{if(!value)throw Error(code);},read=file=>JSON.parse(fs.readFileSync(file,'utf8')),sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),write=(file,value)=>fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n');
export const inside=(root,target)=>{const rel=path.relative(root,target);return rel===''||(rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel));};
function freshEvidence(value){
 need(typeof value==='string'&&path.isAbsolute(value),'DISPLAY_FEED_FRESH_EXTERNAL_EVIDENCE');
 const root=displayOwnerDirectory(value);
 need(!inside(REPO,root)&&!fs.lstatSync(root,{throwIfNoEntry:false}),'DISPLAY_FEED_FRESH_EXTERNAL_EVIDENCE');
 return root;
}
export function parseArgs(args){need(args.length===2&&args[0]==='--evidence-dir'&&typeof args[1]==='string'&&path.isAbsolute(args[1])&&!/[\0\r\n]/.test(args[1]),'DISPLAY_FEED_ARGUMENTS');return{root:freshEvidence(args[1])};}
export function verifyReport(report,spec){
 need(report&&JSON.stringify(Object.keys(report).sort())===JSON.stringify(['cases','passed','scope','suite']),'DISPLAY_FEED_REPORT_SHAPE');
 need(report.suite===spec.suite&&report.scope===spec.originalScope,'DISPLAY_FEED_REPORT_SCOPE');
 const expectedCount = spec.expectedNames.length;
 need(report.passed===expectedCount&&Array.isArray(report.cases)&&JSON.stringify(report.cases)===JSON.stringify(spec.expectedNames)&&new Set(report.cases).size===expectedCount,'DISPLAY_FEED_ORIGINAL_CASES_INCOMPLETE');return{checks:expectedCount,caseNames:report.cases};
}
export function verifyExecution(raw,spec,{fault=null}={}){
 const b=raw.boundary;need(!raw.error&&!raw.signal&&Number.isInteger(raw.exitCode),'DISPLAY_FEED_PROCESS_NOT_COMPLETE');
 need(b&&b.exitCode===raw.exitCode&&Array.isArray(b.denied)&&b.denied.length===0&&b.networkAttempts===0&&b.compilerProcesses===1&&b.builds.length===1&&b.builds[0].outputs===1&&b.outputRedirects>=1,'DISPLAY_FEED_BOUNDARY_INCOMPLETE');
 if(!fault){need(raw.exitCode===0&&raw.report!==null,'DISPLAY_FEED_ORIGINAL_EXIT_OR_REPORT');const verified=verifyReport(raw.report,spec);let stdout;try{stdout=JSON.parse(raw.stdout.trim());}catch{throw Error('DISPLAY_FEED_STDOUT_REPORT_REQUIRED');}need(JSON.stringify(stdout)===JSON.stringify(raw.report),'DISPLAY_FEED_REPORT_STDOUT_MISMATCH');return{...verified,naturalOriginalEndpoint:true};}
 const stderr=typeof raw.stderr==='string'?raw.stderr.replaceAll('\\','/'):'';const firstFrame=stderr.split(/\r?\n/).find(line=>/^\s+at /.test(line));
 need(raw.exitCode===1&&raw.report===null&&/^AssertionError \[ERR_ASSERTION\]:/m.test(stderr)&&firstFrame?.includes('/'+path.basename(spec.script)+':'+fault.originalLine+':'),'DISPLAY_FEED_EXACT_ORIGINAL_FAULT_REQUIRED');
 need(new RegExp('actual: '+fault.expectedActual+'(?:,|\\s)').test(stderr)&&new RegExp('expected: '+fault.expectedExpected+'(?:,|\\s)').test(stderr),'DISPLAY_FEED_WRONG_ASSERTION_VALUES');
 return{fault:fault.id,expectedCase:fault.expectedCase,originalAssertionLine:fault.originalLine,firstFrame,naturalOriginalEndpoint:true};
}
function walk(root){const files=[];function visit(dir){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){if(entry.name==='node_modules')continue;const file=path.join(dir,entry.name);need(!entry.isSymbolicLink(),'DISPLAY_FEED_OUTPUT_REPARSE');if(entry.isDirectory())visit(file);else if(entry.isFile())files.push(file);else throw Error('DISPLAY_FEED_OUTPUT_TYPE');need(files.length<=350,'DISPLAY_FEED_OUTPUT_LIMIT');}}visit(root);return files.sort();}
export async function runDisplayFeed(root){
 root=freshEvidence(root);const spec=read(path.join(REPO,MODULE,'spec.json')),tool=read(path.join(REPO,MODULE,'toolchain-inputs.json'));
 need(fs.realpathSync(process.execPath)===fs.realpathSync(tool.nodeExecutable)&&tool.files.length===6,'DISPLAY_FEED_TOOL_PROFILE');for(const file of tool.files)need(sha(file.path)===file.sha256,'DISPLAY_FEED_TOOL_CHANGED');
 const sources=[...new Set([...moduleSources(),...spec.sources])].map(relative=>{need(!path.isAbsolute(relative)&&!relative.split(/[\\/]/).includes('..'),'DISPLAY_FEED_SOURCE_PATH');const actual=fs.realpathSync(path.join(REPO,relative));need(inside(fs.realpathSync(REPO),actual),'DISPLAY_FEED_SOURCE_ESCAPE');return{path:relative,sha256:sha(actual)};});freshEvidence(root);fs.mkdirSync(root);displayOwnerDirectory(root);
 try{for(const row of sources){const to=path.join(root,'input-sources',row.path);fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(path.join(REPO,row.path),to);need(sha(to)===row.sha256,'DISPLAY_FEED_SNAPSHOT_CHANGED');}
 const frozen=path.join(root,'input-sources',MODULE),argsFile=path.join(root,'job-arguments.json');write(argsFile,['-Node',tool.nodeExecutable,'-Worker',path.join(frozen,'worker.mjs'),'-Root',root]);const env=displayFeedJobEnvironment(root);
 const child=spawnSync(tool.powershellExecutable,['-NoLogo','-NoProfile','-File',path.join(root,'input-sources/tools/ymcc_sim/global/host-process.ps1'),'-ScriptPath',path.join(frozen,'worker.ps1'),'-ArgumentsPath',argsFile],{cwd:REPO,env,windowsHide:true,encoding:'utf8',timeout:60000,maxBuffer:3*1024*1024});fs.writeFileSync(path.join(root,'job.stdout.log'),child.stdout??'');fs.writeFileSync(path.join(root,'job.stderr.log'),child.stderr??'');need(child.status===0&&!child.error&&!child.signal&&(child.stdout??'').includes('YMCC_SIM_OWNED_JOB childPid='),'DISPLAY_FEED_OWNED_JOB_NOT_COMPLETE');
 const worker=read(path.join(root,'worker-result.json'));need(worker.status==='PASS'&&worker.passed===true&&worker.positive.checks===spec.expectedNames.length&&worker.negatives.length===2&&worker.negatives.every((r,i)=>r.fault===spec.faults[i].id),'DISPLAY_FEED_WORKER_INCOMPLETE');
 for(const row of sources)need(sha(path.join(REPO,row.path))===row.sha256&&sha(path.join(root,'input-sources',row.path))===row.sha256,'DISPLAY_FEED_SOURCE_CHANGED_DURING_RUN');for(const file of tool.files)need(sha(file.path)===file.sha256,'DISPLAY_FEED_TOOL_CHANGED_DURING_RUN');
 const result={schemaVersion:1,id:CASE_ID,status:'PASS',passed:true,originalChecks:worker.positive.checks,positive:worker.positive,negatives:worker.negatives,sourceHashes:[...sources,...walk(root).map(file=>({path:file,sha256:sha(file)}))],sourceChanges:[],executedProductModules:spec.buildInputs,executionScope:{originalScriptAndAssertionsUnchanged:true,clock:'Original deterministic monotonic test clock and timer map',loopsAreNotAdditionalCases:true,privateFaultsAreCounterexamplesNotHistoricalIncidents:true},inputConsumerStateFeedback:{input:'Original pushes, duplicated/bursty samples, virtual time, subscription/disposal and pure layout inputs',consumer:'Actual createLatestDisplayFeed/monitorSnapshotDisplayKey and monitorLayout exports',state:'Latest-only cache, at-most-one timer, 1Hz publication, health invalidation, observer faults and reclaim',feedback:'Complete report for the registered cases; two private current-source faults caught at original assertion lines'},boundary:{ownedWindowsJob:true,observer:'Existing exact captured resolver/observer reused unchanged; only esbuild service allowed',realHardware:false,nativeOrHost:false,browser:false,ipc:false,installedApplication:false,legacyBuildOutputTouched:false,productChanges:0,physicalAcceptance:false},remainingGaps:['Existing related factory coverage is not claimed again','Virtual timer scheduling is not a real browser/OS performance benchmark','These cases do not prove all reentrant/mutable-view branches or whole-product coverage'],fullGoalComplete:false};write(path.join(root,'result.json'),result);return result;
 }catch(error){write(path.join(root,'failure.json'),{status:'FAIL',message:error.message,originalFailuresPreserved:true});throw error;}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){try{const{root}=parseArgs(process.argv.slice(2)),r=await runDisplayFeed(root);console.log(JSON.stringify({id:CASE_ID,status:r.status,checks:r.originalChecks,negativeFaults:r.negatives.map(r=>r.fault),hashRows:r.sourceHashes.length}));}catch(error){console.error(error.stack);process.exitCode=2;}}
