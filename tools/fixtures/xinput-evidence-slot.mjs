import fs from 'node:fs';
import path from 'node:path';
import {displayOwnerDirectory} from '../boot_modes_fixture/harness.mjs';
import {calibrationFixtureChildEnvironment} from './hc_reviewed_calibration/toolchain.mjs';

// Retained single-stage evidence only. Never fold a previous attempt into a
// new one or overwrite a completed report after a partial manual cleanup.
export function claimXinputRun(requested){
 const root=displayOwnerDirectory(requested);
 const runs=displayOwnerDirectory(path.join(root,'runs'));
 for(const file of ['summary.json','REPORT.md']){
  if(fs.lstatSync(path.join(root,file),{throwIfNoEntry:false}))throw Error('XINPUT_EVIDENCE_PRESENT: '+root);
 }
 fs.mkdirSync(runs,{recursive:true});
 displayOwnerDirectory(runs);
 if(fs.readdirSync(runs).length)throw Error('XINPUT_PENDING_RUN: '+runs);
 const slot=path.join(runs,'single');
 fs.mkdirSync(slot);
 return displayOwnerDirectory(slot);
}
// Multi-stage feedback runs share the original fragments and latest summary.
// Each stage owns one exclusive leaf; never recycle failed or historical evidence.
export function claimFeedbackStage(requested,{production,resumeOld,feedbackExit}){
 const root=displayOwnerDirectory(requested);
 if((resumeOld||feedbackExit)&&!production || (resumeOld&&feedbackExit))throw Error('XINPUT_INVALID_STAGE');
 const stage=feedbackExit?'exit':resumeOld?'resume':production?'current':'base';
 for(const file of ['baseline-fragments.json','summary.json','main-integration.patch']){
  const target=path.join(root,file),entry=fs.lstatSync(target,{throwIfNoEntry:false});
  if(entry&&(!entry.isFile()||entry.isSymbolicLink()||entry.nlink!==1))throw Error('XINPUT_UNSAFE_FILE: '+target);
  if(entry&&stage==='base'&&file==='main-integration.patch')throw Error('XINPUT_EVIDENCE_PRESENT: '+target);
 }
 const slot=displayOwnerDirectory(path.join(root,'runs',stage));
 fs.mkdirSync(path.dirname(slot),{recursive:true});
 displayOwnerDirectory(path.dirname(slot));
 try{fs.mkdirSync(slot);}catch(error){
  if(error.code==='EEXIST')throw Error('XINPUT_PENDING_STAGE: '+slot);
  throw error;
 }
 return displayOwnerDirectory(slot);
}
// Legacy Host validations retain one result (including a failed attempt).
// Do not allocate a new tree on rerun or replace a surviving legacy receipt.
export function claimHostValidation(requested){
 const root=displayOwnerDirectory(requested);
 if(fs.lstatSync(path.join(root,'latest-validation.json'),{throwIfNoEntry:false}))
  throw Error('HOST_VALIDATION_RECEIPT_PRESENT: '+root);
 const run=displayOwnerDirectory(path.join(root,'run-single'));
 fs.mkdirSync(root,{recursive:true});
 displayOwnerDirectory(root);
 try{fs.mkdirSync(run);}catch(error){
  if(error.code==='EEXIST')throw Error('HOST_VALIDATION_PENDING: '+run);
  throw error;
 }
 return displayOwnerDirectory(run);
}
// A zero failure counter alone is not evidence that the reviewed tests ran.
export function verifyHostCases(result,kind,requiredFailure=null){
 const [count,version,flags]={
  timing:[36,1,{pureInjected:true,hostOrHardwareStarted:false}],
  pending:[25,1,{realHostRun:false,realSDKRun:false,realThreadStarted:false,deviceOrPnPAPIInvoked:false}],
  stop:[24,2,{pureFakeOperations:true,targetAssemblyLoaded:false,realThreadsStarted:false,devicesOrDriversInvoked:false}]
 }[kind];
 const rows=result?.cases;
 if(result?.version!==version||!Array.isArray(rows)||rows.length!==count||
    Object.entries(flags).some(([key,value])=>result[key]!==value)||
    rows.some(c=>typeof c?.name!=='string'||!c.name.trim()||!['pass','fail'].includes(c.status))||
    new Set(rows.map(c=>c.name)).size!==count)throw Error('HOST_CASE_SHAPE: '+kind);
 const failed=rows.filter(c=>c.status==='fail').map(c=>c.name);
 if(result.failed!==failed.length||result.passed!==count-failed.length||
    (requiredFailure===null?failed.length!==0:!failed.includes(requiredFailure)))
  throw Error('HOST_CASE_OUTCOME: '+kind+' '+JSON.stringify(failed));
 return failed;
}
export function hostValidationDotnet(){
 const sdk=path.resolve(import.meta.dirname,'../../../../../Environment/Toolchains/dotnet-sdk/10.0.400');
 return process.env.DOTNET_EXE??path.join(displayOwnerDirectory(sdk),'dotnet.exe');
}
export function hostValidationEnvironment(run){
 const env=xinputEnvironment(run);
 const local={DOTNET_CLI_HOME:run,DOTNET_GENERATE_ASPNET_CERTIFICATE:'false',
  DOTNET_SKIP_FIRST_TIME_EXPERIENCE:'1',DOTNET_MULTILEVEL_LOOKUP:'0',NUGET_PACKAGES:path.join(run,'packages'),
  NUGET_HTTP_CACHE_PATH:path.join(run,'http-cache'),NUGET_PLUGINS_CACHE_PATH:path.join(run,'plugins-cache'),
  NUGET_SCRATCH:path.join(run,'nuget-tmp'),DOTNET_BUNDLE_EXTRACT_BASE_DIR:path.join(run,'bundle'),
  MSBUILDDISABLENODEREUSE:'1',UseSharedCompilation:'false',DOTNET_CLI_USE_MSBUILD_SERVER:'0'};
 for(const key of Object.keys(env))if(Object.keys(local).some(k=>k.toUpperCase()===key.toUpperCase()))delete env[key];
 return {...env,...local};
}
export function xinputEnvironment(run){
 return calibrationFixtureChildEnvironment(displayOwnerDirectory(run));
}
