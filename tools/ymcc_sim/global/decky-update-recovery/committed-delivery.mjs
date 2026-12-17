import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import crypto from 'node:crypto';import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
import {prepareCommittedDeliverySource,prepareSharedPowerRevocationSource,prepareSharedPowerProjectionSource} from './native-source-admission.mjs';
import {calibrationToolchainPreamble} from '../../../fixtures/hc_reviewed_calibration/toolchain.mjs';
const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'../../../..');
const compactMembers=['fixture.obj','fixture.exe','fixture.cpp','json.hpp'];
export function assertWorkspaceOutput(out){
 const workspace=path.resolve(root,'../../..'),relative=path.relative(workspace,out);
 assert(relative&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith(`..${path.sep}`),
  'COMMITTED_DELIVERY_OUTPUT_OUTSIDE_WORKSPACE');
 // The scoped dispatcher may pass a new nested directory; inspect its nearest existing ancestor.
 for(let cursor=out;;cursor=path.dirname(cursor)){
  const stat=fs.lstatSync(cursor,{throwIfNoEntry:false});
  if(!stat)continue;
  assert(stat.isDirectory()&&!stat.isSymbolicLink()&&path.relative(cursor,fs.realpathSync(cursor))==='',
   'COMMITTED_DELIVERY_OUTPUT_REDIRECTED_OR_NOT_DIRECTORY');
  break;
 }
}
export function committedDeliveryChildEnvironment(out,inherited=process.env){
 const temp=path.resolve(out);
 return {...Object.fromEntries(Object.entries(inherited).filter(([key])=>!['TEMP','TMP','TMPDIR'].includes(key.toUpperCase()))),
  TEMP:temp,TMP:temp,TMPDIR:temp};
}
function assertCompactEvidenceDirectory(directory){
 const core=path.resolve(root,'../../../Testing/YMCC');
 const actual=fs.realpathSync(directory),relative=path.relative(core,actual);
 assert.equal(path.relative(directory,actual),'','COMMITTED_DELIVERY_COMPACT_REDIRECTED');
 assert(relative&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith(`..${path.sep}`),'COMMITTED_DELIVERY_COMPACT_OUTSIDE_CORE');
}
export function compactCommittedEvidence(out,timeout){
 assertCompactEvidenceDirectory(out);
 const fingerprint=file=>{
  const stat=fs.lstatSync(file);
  assert(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1,'COMMITTED_DELIVERY_COMPACT_NOT_OWNED_FILE');
  assert.equal(path.relative(file,fs.realpathSync(file)),'','COMMITTED_DELIVERY_COMPACT_REDIRECTED');
  return {name:path.basename(file),bytes:stat.size,sha256:crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')};
 };
 const targets=compactMembers.map(name=>path.join(out,name)),before=targets.map(fingerprint);
 const at=performance.now();
 const compact=spawnSync(path.join(process.env.SystemRoot??'C:/Windows','System32','compact.exe'),['/C','/Q',...targets],
  {cwd:out,env:committedDeliveryChildEnvironment(out),windowsHide:true,timeout});
 assert.deepEqual(targets.map(fingerprint),before,'COMMITTED_DELIVERY_COMPACT_BYTES_CHANGED');
 return {status:compact.status===0&&!compact.error?'COMPRESSED':'COMPRESSION_FAILED',files:before,exitCode:compact.status,error:compact.error?.message??null,signal:compact.signal,elapsedMs:performance.now()-at,stdoutBase64:compact.stdout?.toString('base64')??null,stderrBase64:compact.stderr?.toString('base64')??null};
}
export function finishCommittedEvidence({enabled,out,deadline,ephemeral=false,now=Date.now,compact=compactCommittedEvidence}){
 // Scratch successes are removed and failures are archived by packFailedRun.
 if(ephemeral)return {};
 const sim=path.resolve(root,'../../../Testing/YMCC/Evidence/Build/Sim');
 const relative=path.relative(sim,out);
 if(!enabled&&(path.isAbsolute(relative)||! /^(Runs|Temp)[\\/].+/i.test(relative)))return {};
 // Leave time for the hash readback and result receipt after the optional child.
 const timeout=Math.min(20000,deadline-now()-2000);
 return {evidenceStorage:timeout>0?compact(out,timeout):{status:'SKIPPED_DEADLINE'}};
}
export function executeReadyPair(readyPair,execute,processes,allocateTimeout=()=>15000){
 const results=[];
 for(const name of readyPair){
  const timeout=allocateTimeout();
  if(timeout<=0)break;
  try{
   const execution=execute(name,timeout);
   assert([0,1,2].includes(execution.status),'COMMITTED_DELIVERY_EXIT_INVALID');
   const behavior=execution.status===2?null:JSON.parse(execution.stdout);
   if(execution.status!==2)assert.deepEqual(behavior?.cases,[name],'SHARED_POWER_PROJECTION_EXECUTED_CASE_SET');
   results.push({name,exitCode:execution.status,behavior});
   if(execution.status!==0)break;
  }catch(error){
   const row=processes.find(row=>row.name==='execute-'+name);
   results.push({name,exitCode:row?.exitCode??null,behavior:null,error:error.message});
   break;
  }
 }
 return {passed:results.length===readyPair.length&&results.every(row=>row.exitCode===0&&!row.error),results,notRun:readyPair.slice(results.length)};
}
export function runCommittedDelivery({repo=root,out,selectedCase=null,sharedPowerRevocation=false,sharedPowerProjection=false,compactEvidence=false,ephemeral=false}){
 const inherited=process.env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS,deadline=inherited===undefined?Infinity:Number(inherited);
 assert(inherited===undefined||(/^[1-9]\d*$/.test(inherited)&&Number.isSafeInteger(deadline)),'COMMITTED_DELIVERY_INVALID_DEADLINE');
 const stageTimeout=cap=>{const remaining=deadline-Date.now();assert(remaining>0,'COMMITTED_DELIVERY_DEADLINE_EXHAUSTED');return Math.min(cap,remaining);};
 stageTimeout(1);
 assert(!(sharedPowerRevocation&&sharedPowerProjection),'CONFLICTING_SHARED_POWER_SELECTION');
 const scoped=sharedPowerRevocation||sharedPowerProjection;
 const remoteProvider=sharedPowerRevocation&&typeof selectedCase==='string'&&selectedCase.startsWith('remote-provider-');
 const started=performance.now();assert(out,'COMMITTED_DELIVERY_FRESH_OUTPUT_REQUIRED');
 out=path.resolve(out);
 assertWorkspaceOutput(out);
 assert(!fs.existsSync(out),'COMMITTED_DELIVERY_FRESH_OUTPUT_REQUIRED');
 if(compactEvidence)assertCompactEvidenceDirectory(path.dirname(out));
 const save=(name,value)=>fs.writeFileSync(path.join(out,name),typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value,null,2)+'\n',{flag:'wx'}),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
 const files=['native/main.cpp','native/sleep_power_dispatch.h','native/sleep_power_state.h','deps/json/json.hpp','tools/ymcc_sim/global/decky-update-recovery/committed-delivery.cpp','tools/ymcc_sim/global/decky-update-recovery/committed-delivery.mjs','tools/ymcc_sim/global/decky-update-recovery/native-source-admission.mjs','tools/fixtures/hc_reviewed_calibration/toolchain.mjs'];
 const revocationHeaders=['sleep_power_revocation.h','sleep_power_observation.h','recovery_power_boundary.h','sleep_cancel_ready.h','sleep_power_remote_transport.h','sleep_power_remote_provider.h','sleep_power_remote_contract.h'];
 if(sharedPowerRevocation)files.push(...revocationHeaders.map(name=>'native/'+name),'tools/ymcc_sim/global/decky-update-recovery/shared-power-revocation.cpp');
 if(sharedPowerProjection)files.push('native/sleep_power_observation.h','native/sleep_power_state.h','native/sleep_kernel_cycle.h','native/fan_physical_wake.h','native/fan_resume_owner.h','native/msi_native_foreground_isolation_runtime.h','native/steam_original_recovery_runtime.h','native/steam_original_recovery_policy.h','native/sleep_recovery_auto.h','native/sleep_resume_classification_native.inc','native/recovery_power_boundary.h','native/sleep_power_revocation.h','tools/ymcc_sim/global/decky-update-recovery/shared-power-projection.cpp');
 if(!sharedPowerRevocation)files.push('native/recovery_resume_commit.h');
 if(remoteProvider)files.push('tools/ymcc_sim/global/decky-update-recovery/shared-power-remote-provider.h');
 if(sharedPowerProjection)files.push("native/steam_cssloader_guard.h","native/worker_thread_name.h","native/process_inventory.h","native/steam_session_observer.h","native/steam_cssloader_mode.h","native/decky_sidebar_launch.h","native/steam_listener_executor.h","native/steam_source_owner.h","native/steam_window_event_budget.h","native/steam_ui_epoch.h","native/process_efficiency.h","native/process_handle_inheritance.h");
 if(sharedPowerProjection)files.push('native/sleep_cancel_ready.h','native/sleep_wake_admission.h','native/steam_startup_capture_diagnostic.h');
 if(sharedPowerProjection)files.push('native/steam_ui_mode_observer.h','native/steam_account_facts.h','native/steam_ui_mode_cache_miss.h');
 if(sharedPowerProjection)files.push('native/steam_session_registry_watch.h');
 const recoveryObservationHeaders=['steam_game_tracker_observation.h','sleep_steam_tracking.h','sleep_steam_capture.h'];
 if(sharedPowerProjection)files.push(...recoveryObservationHeaders.map(name=>'native/'+name));
 if(sharedPowerProjection)files.push('native/power_source_state.h','native/steam_wallpaper_foreground.h','native/cpu_undervolt_trial_native.h','native/startup_resume_delivery.h');
 if(ephemeral)files.push(...scratchInputs);
 const source=new Map(files.map(relative=>{stageTimeout(1);return [relative,fs.readFileSync(path.join(repo,relative))];}));
 const templateFile='tools/ymcc_sim/global/decky-update-recovery/'+(sharedPowerProjection?'shared-power-projection.cpp':sharedPowerRevocation?'shared-power-revocation.cpp':'committed-delivery.cpp');
 const prepared=(sharedPowerProjection?prepareSharedPowerProjectionSource:sharedPowerRevocation?prepareSharedPowerRevocationSource:prepareCommittedDeliverySource)({main:source.get('native/main.cpp').toString('utf8'),template:source.get(templateFile).toString('utf8'),remoteProvider,...(sharedPowerProjection?{msiHeader:source.get('native/msi_native_foreground_isolation_runtime.h').toString('utf8'),recoveryRuntime:source.get('native/steam_original_recovery_runtime.h').toString('utf8'),recoveryAuto:source.get('native/sleep_recovery_auto.h').toString('utf8'),classificationSource:source.get('native/sleep_resume_classification_native.inc').toString('utf8')}:{})});
 const readyPair=sharedPowerProjection&&selectedCase==='ready-startup-msi-pair'
  ?['ready-classification-startup-current-consumer','msi-ready-revalidates-at-private-hold-release']:null;
 const expectedCases=readyPair??(selectedCase?[selectedCase]:prepared.caseNames);
 if(scoped&&selectedCase!==null)assert(expectedCases.every(name=>prepared.caseNames.includes(name)),sharedPowerProjection?'UNKNOWN_SHARED_POWER_PROJECTION_CASE':'UNKNOWN_SHARED_POWER_REVOCATION_CASE');
 stageTimeout(1);
 assertWorkspaceOutput(out);
 fs.mkdirSync(out,{recursive:true});
 save('fixture.cpp',prepared.code);save('sleep_power_dispatch.h',source.get('native/sleep_power_dispatch.h'));save('sleep_power_state.h',source.get('native/sleep_power_state.h'));save('json.hpp',source.get('deps/json/json.hpp'));
 if(sharedPowerRevocation)for(const name of revocationHeaders)save(name,source.get('native/'+name));
 if(!sharedPowerRevocation)save('recovery_resume_commit.h',source.get('native/recovery_resume_commit.h'));
 if(sharedPowerProjection)save('startup_resume_delivery.h',source.get('native/startup_resume_delivery.h'));
 if(sharedPowerProjection)for(const name of ['sleep_power_revocation.h','sleep_power_observation.h','recovery_power_boundary.h','steam_original_recovery_policy.h','fan_physical_wake.h','fan_resume_owner.h'])save(name,source.get('native/'+name));
 if(sharedPowerProjection)for(const name of ["steam_cssloader_guard.h","worker_thread_name.h","process_inventory.h","steam_session_observer.h","steam_cssloader_mode.h","decky_sidebar_launch.h","steam_listener_executor.h","steam_source_owner.h","steam_window_event_budget.h","steam_ui_epoch.h","process_efficiency.h","process_handle_inheritance.h"])save(name,source.get('native/'+name));
 if(sharedPowerProjection)for(const name of ['sleep_cancel_ready.h','sleep_kernel_cycle.h','sleep_wake_admission.h','steam_startup_capture_diagnostic.h'])save(name,source.get('native/'+name));
 if(sharedPowerProjection)for(const name of ['steam_ui_mode_observer.h','steam_account_facts.h','steam_ui_mode_cache_miss.h'])save(name,source.get('native/'+name));
 if(sharedPowerProjection)save('steam_session_registry_watch.h',source.get('native/steam_session_registry_watch.h'));
 if(sharedPowerProjection)for(const name of recoveryObservationHeaders)save(name,source.get('native/'+name));
 if(sharedPowerProjection)for(const name of ['power_source_state.h','steam_wallpaper_foreground.h','cpu_undervolt_trial_native.h'])save(name,source.get('native/'+name));
 if(remoteProvider)save('shared-power-remote-provider.h',source.get('tools/ymcc_sim/global/decky-update-recovery/shared-power-remote-provider.h'));
 save('TASK.json',{schemaVersion:1,originalId:'plugins.decky-update-recovery',selection:sharedPowerProjection?'shared-power-projection-only':sharedPowerRevocation?'shared-power-revocation-only':'committed-delivery-only',selectedCase,...(scoped?{expectedCases}:{}),sourceHashes:[...source].map(([relative,bytes])=>({relative,bytes:bytes.length,sha256:sha(bytes)})),extraction:prepared.extraction,compiledSha256:sha(prepared.code),physicalOrIndividualConsumerProof:false});
 const vc=process.env.YMCC_VCVARS64??'C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat',q=p=>{assert(!/["%\r\n]/.test(p));return '"'+p+'"';},exe=path.join(out,'fixture.exe');
 const command=calibrationToolchainPreamble(vc,{boundInheritedPath:true})+'set VSLANG=1033\r\ncl /nologo /std:c++20 /utf-8 /EHsc /W4 /WX /permissive- /sdl /O2 /MT /DNDEBUG /I'+q(out)+' '+q(path.join(out,'fixture.cpp'))+' /Fo'+q(path.join(out,'fixture.obj'))+' /Fe'+q(exe)+' /sourceDependencies '+q(path.join(out,'dependencies.json'))+' /link /VERBOSE:LIB'+(sharedPowerProjection?' advapi32.lib user32.lib ws2_32.lib':'')+'\r\nexit /b %errorlevel%\r\n';save('build.cmd',command);
 const childEnv=committedDeliveryChildEnvironment(out);
 const processes=[],call=(name,program,args,timeout)=>{const at=performance.now(),r=spawnSync(program,args,{cwd:out,env:childEnv,encoding:'utf8',windowsHide:true,timeout,maxBuffer:8*1024*1024}),row={name,program,args,pid:r.pid,exitCode:r.status,error:r.error?.message,signal:r.signal,timeoutMs:timeout,elapsedMs:performance.now()-at};save(name+'-PROCESS.json',row);save(name+'.stdout.log',r.stdout??'');save(name+'.stderr.log',r.stderr??'');processes.push(row);assert(!r.error&&!r.signal,'COMMITTED_DELIVERY_PROCESS_INTERRUPTED');return r;};
 const compile=call('compile',process.env.ComSpec??'C:/Windows/System32/cmd.exe',['/d','/c',path.join(out,'build.cmd')],stageTimeout(60000));assert.equal(compile.status,0,'COMMITTED_DELIVERY_COMPILE_FAILED');
 const finishStorage=()=>finishCommittedEvidence({enabled:compactEvidence,out,deadline,ephemeral});
 if(readyPair){
  const {passed,results,notRun}=executeReadyPair(readyPair,(name,timeout)=>call('execute-'+name,exe,[name],timeout),processes,()=>Math.min(15000,deadline-Date.now()));
  const result={schemaVersion:1,status:passed?'PASS_SCOPED_COMMITTED_CONTINUATION':'FAIL_SCOPED_COMMITTED_CONTINUATION',passed,selectedCase,results,notRun,processes,...finishStorage(),elapsedMs:performance.now()-started,defaultDeckyParentExecuted:false,realSteamOrDevices:false};
  save('RESULT.json',result);
  console.log(JSON.stringify({status:result.status,cases:results.length,assertions:results.reduce((n,row)=>n+(row.behavior?.assertions??0),0)}));
  if(!passed)process.exitCode=results.at(-1)?.exitCode||1;
  return result;
 }
 const execution=call('execute',exe,selectedCase?[selectedCase]:[],stageTimeout(15000));assert([0,1,2].includes(execution.status),'COMMITTED_DELIVERY_EXIT_INVALID');
 const behavior=execution.status===2?null:JSON.parse(execution.stdout);if(scoped&&behavior)assert.deepEqual(behavior.cases,selectedCase?[selectedCase]:prepared.caseNames,sharedPowerProjection?'SHARED_POWER_PROJECTION_EXECUTED_CASE_SET':'SHARED_POWER_REVOCATION_EXECUTED_CASE_SET');
 const result={schemaVersion:1,status:execution.status===0?'PASS_SCOPED_COMMITTED_CONTINUATION':'FAIL_SCOPED_COMMITTED_CONTINUATION',passed:execution.status===0,selectedCase,behavior,processes,...finishStorage(),elapsedMs:performance.now()-started,defaultDeckyParentExecuted:false,realSteamOrDevices:false};
 save('RESULT.json',result);console.log(JSON.stringify({status:result.status,cases:behavior?.cases.length,assertions:behavior?.assertions,failures:behavior?.failures}));if(execution.status!==0)process.exitCode=execution.status;return result;
}
export function completedCompileFailure(error,record,target){
 return error?.code==='ERR_ASSERTION'&&
  ['COMMITTED_DELIVERY_COMPILE_FAILED','RECOVERY_POWER_COMPILE_FAILED'].includes(error.message.split('\n')[0])&&
  record?.name==='compile'&&Number.isInteger(record.pid)&&record.pid>0&&
  Number.isInteger(record.exitCode)&&record.exitCode>0&&record.exitCode===error.actual&&
  record.signal===null&&record.error===undefined&&
  record.args?.at(-1)===path.join(target,'build.cmd');
}
import {archivePowerShell,archiveEnvironment,checkScratchBudget,writeFailureArchive} from '../../../fixtures/fixture_failure_budget.mjs';
const scratchInputs=['tools/fixtures/fixture_failure_budget.mjs','tools/fixtures/hwinfo_fixture_output.mjs',
 'tools/ymcc_sim/global/decky-update-recovery/pack-failure.ps1'];
export function checkFailureBudget(current,io=fs){
 return checkScratchBudget(current,'committed-delivery',io);
}
function packFailedRun(target,compileError){
 const remaining=Number(process.env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS??Infinity)-Date.now();
 if(!(remaining>3000))return;
 const fingerprint=file=>{
  const stat=fs.lstatSync(file,{bigint:true});
  assert(stat.isFile()&&stat.nlink===1n&&stat.size<=64n*1024n*1024n);
  return [stat.dev,stat.ino,stat.birthtimeNs,stat.ctimeNs,stat.mtimeNs,stat.size].join(':');
 };
 const inspect=()=>{
  assertWorkspaceOutput(target);
  const names=fs.readdirSync(target).sort();
  assert(names.length<=128);
  if(compileError){
   assert(!names.includes('RESULT.json')&&!names.some(name=>name.startsWith('execute')));
   assert(['compile-PROCESS.json','compile.stdout.log','compile.stderr.log','build.cmd'].every(name=>names.includes(name)));
   const receipt=path.join(target,'compile-PROCESS.json');
   fingerprint(receipt);
   assert(fs.statSync(receipt).size<=65536);
   assert(completedCompileFailure(compileError,JSON.parse(fs.readFileSync(receipt,'utf8')),target));
  }else assert(names.includes('RESULT.json'));
  return names.map(name=>[name,fingerprint(path.join(target,name))]);
 };
 const original=inspect();
 const child=spawnSync(archivePowerShell,['-NoProfile','-NonInteractive','-File',path.join(here,'pack-failure.ps1'),'-Run',target],
  {cwd:path.dirname(target),env:archiveEnvironment(path.dirname(target)),encoding:'utf8',windowsHide:true,
   timeout:Math.min(15000,remaining-2000),maxBuffer:24*1024*1024});
 assert(child.status===0&&!child.error,'FAILURE_PACKER_UNAVAILABLE');
 const {archive,files,sha256}=JSON.parse(child.stdout);
 const data=Buffer.from(archive,'base64');
 const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex').toUpperCase();
 assert(data.length<=16*1024*1024&&hash(data)===sha256);
 assert.deepEqual(Object.keys(files).sort(),original.map(([name])=>name));
 assert.deepEqual(inspect(),original);
 for(const [name] of original)assert.equal(hash(fs.readFileSync(path.join(target,name))),files[name]);
 const dest=path.join(path.dirname(target),'failure.zip');
 writeFailureArchive(dest,data);
 const saved=fingerprint(dest);
 assert.equal(hash(fs.readFileSync(dest)),sha256);
 assert.deepEqual(inspect(),original);
 for(const [name,id] of original){
  const file=path.join(target,name);
  assertWorkspaceOutput(target);
  assert.equal(fingerprint(dest),saved);
  assert.equal(fingerprint(file),id);
  fs.unlinkSync(file);
 }
 fs.rmdirSync(target);
 console.error('YMCC_FAILURE_ARCHIVE:',dest,sha256);
}
async function main(){
 let ephemeral=false;
 let out=null,selectedCase=null,sharedPowerRevocation=false,sharedPowerProjection=false,recoverySharedPower=false,compactEvidence=false;for(let i=2;i<process.argv.length;i++){const arg=process.argv[i];if(arg==='--ephemeral'){assert(!ephemeral);ephemeral=true;continue;}if(arg==='--compact-evidence'){assert(!compactEvidence);compactEvidence=true;continue;}if(arg==='--recovery-shared-power-only'){assert(!recoverySharedPower);recoverySharedPower=true;continue;}if(arg==='--shared-power-revocation-only'){assert(!sharedPowerRevocation);sharedPowerRevocation=true;continue;}if(arg==='--shared-power-projection-only'){assert(!sharedPowerProjection);sharedPowerProjection=true;continue;}assert(['--evidence-dir','--case'].includes(arg)&&process.argv[i+1]&&!process.argv[i+1].startsWith('--'),'COMMITTED_DELIVERY_INVALID_ARGUMENT');if(arg==='--evidence-dir'){assert(!out);out=path.resolve(process.argv[++i]);}else{assert(!selectedCase);selectedCase=process.argv[++i];}}
 if(ephemeral)assert(!out&&!compactEvidence,'CONFLICTING_EPHEMERAL_OUTPUT');
 else assert(out,'COMMITTED_DELIVERY_OUTPUT_REQUIRED');
 if(recoverySharedPower)assert(!sharedPowerRevocation&&!sharedPowerProjection&&!compactEvidence,'CONFLICTING_SHARED_POWER_SELECTION');
 const recovery=recoverySharedPower?await import('../../../fixtures/recovery_shared_power.mjs'):null;
 const execute=target=>recovery
  ?recovery.runRecoverySharedPower({repo:root,out:target,selectedCase,storageInputs:ephemeral?scratchInputs:[]})
  :runCommittedDelivery({out:target,selectedCase,sharedPowerRevocation,sharedPowerProjection,compactEvidence,ephemeral});
 if(ephemeral){
  const {withHwinfoFixtureOutput}=await import('../../../fixtures/hwinfo_fixture_output.mjs');
  let retain=false;
  withHwinfoFixtureOutput(null,'committed-delivery',(dir,_env,measure)=>{
   checkFailureBudget(dir);
   const target=path.join(dir,'run');
   try{
    const result=execute(target);
    retain=result.passed!==true;
    measure(target);
    if(retain){
     try{packFailedRun(target);}
     catch(error){console.error('YMCC_FAILURE_ARCHIVE_INCOMPLETE:',error.message);}
    }
   }catch(error){
    retain=fs.existsSync(target);
    if(retain&&error.code==='ERR_ASSERTION'&&/^(COMMITTED_DELIVERY|RECOVERY_POWER)_COMPILE_FAILED\b/.test(error.message)){
     try{measure(target);packFailedRun(target,error);}
     catch(packError){console.error('YMCC_FAILURE_ARCHIVE_INCOMPLETE:',packError.message);}
    }
    throw error;
   }
  },{retainScratch:()=>retain});
 }else{
  execute(out);
 }
}
// Let this module finish evaluating before the recovery helper imports its exports.
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 main().catch(error=>{console.error(error);process.exitCode=1;});
}
