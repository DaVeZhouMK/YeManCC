import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {bootFixtureChildEnvironment} from './harness.mjs';
import {extract} from '../fixtures/legion_motion_consumer/extract_main.mjs';
import {calibrationToolchainPreamble} from '../fixtures/hc_reviewed_calibration/toolchain.mjs';

export async function runAutomaticRecoveryWorker({root,dir,apiInputs,actualBridge}) {
  const hash=value=>createHash('sha256').update(value).digest('hex');
  const pin=file=>({path:fs.realpathSync.native(file),bytes:fs.statSync(file).size,sha256:hash(fs.readFileSync(file))});
  const write=(name,value)=>fs.writeFileSync(path.join(dir,name),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
  const main=fs.readFileSync(root+'/native/main.cpp','utf8'),automatic=fs.readFileSync(root+'/native/sleep_recovery_auto.h','utf8');
  const classification=fs.readFileSync(root+'/native/sleep_resume_classification_native.inc','utf8');
  assert.match(main,/static int\s+g_poolSize\s*=\s*3\s*;/);
  const originals={};
  const get=(source,name,kind)=>{const code=extract(source,name,kind).code;originals[name]={sha256:hash(code),text:code};return code;};
  const owner=['ymSettingsBootWriteMatches','mouseModeBootOwnerCheck'].map(name=>get(main,name)).join('\n');
  const power=['currentPowerGeneration','sleepSteamRecoveryAllows','joinThreadBoundedForExit'].map(name=>get(main,name)).join('\n');
  const start=main.indexOf('static std::mutex g_poolMx;'),end=main.indexOf('static bool monitorHWiNFOCancelled()',start);assert(start>0&&end>start);
  const globals=main.slice(start,end),limit=main.match(/^static constexpr size_t IPC_POOL_QUEUE_LIMIT = 32;/m);assert(limit);
  const pool=['poolStartLocked','poolSubmit','poolStop'].map(name=>get(main,name)).join('\n');
  const classifier=get(classification,'SgResumeClassificationState','struct')+'\nstatic SgResumeClassificationState g_sgResumeClassification;\nstatic std::atomic<unsigned long long> g_sgWakeClassificationBlockedGeneration{0};\n'+get(classification,'sharedSleepWakeClassified');
  const currentLocked=get(automatic,'currentLocked');
  const omitScopeGate=(source,gate)=>{
    assert.equal(source.split(gate).length,2,gate);
    return source.replace(gate,'');
  };
  const unsafeCurrent=omitScopeGate(omitScopeGate(currentLocked,'sleepSteamRecoveryAllows(gen,epoch)&&'),
    '&&wakeOperationAllowedLocked(gen,epoch)');
  const returnAt=currentLocked.indexOf('    return ');
  assert(returnAt>0);
  const injectedCurrent=currentLocked.slice(0,returnAt)+
    '    if(sourceMutation){\n'+unsafeCurrent.slice(returnAt,unsafeCurrent.lastIndexOf('}'))+'    }\n'+currentLocked.slice(returnAt);
  const queued=get(automatic,'runQueuedObservation');
  const bodyAt=queued.indexOf('{')+1;
  assert(bodyAt>0);
  const observedQueue=queued.slice(0,bodyAt)+'\n    FixtureWorkerCompletion fixtureCompletion;'+queued.slice(bodyAt);
  const substitute=(source,from,to)=>{
    assert.equal(source.split(from).length,2);
    return source.replace(from,()=>to);
  };
  const workerHeader=substitute(substitute(automatic,currentLocked,injectedCurrent),queued,observedQueue);
  fs.writeFileSync(path.join(dir,'worker-recovery.h'),workerHeader,{flag:'wx'});
  const anchor='    ipc_on("sleepRecovery.autoSet", [](const json& a) -> json {',at=main.indexOf(anchor),last=main.indexOf('\n    });',at);assert(at>0&&last>at&&main.indexOf(anchor,at+anchor.length)<0);
  const registration=main.slice(at,last+'\n    });'.length);
  let source=fs.readFileSync(root+'/tools/boot_modes_fixture/automaticRecoveryWorker.cpp.in','utf8');
  const replace=(from,to)=>{assert.equal(source.split(from).length,2,from);source=source.replace(from,to);};
  replace('// ORIGINAL_POWER_AND_POOL',power+'\n'+classifier+'\n'+globals+'\n'+limit[0]+'\n'+pool);
  replace('// ORIGINAL_OWNER',owner);
  replace('// ORIGINAL_REGISTRATION','static void registerAutomaticRecovery(){\n'+registration+'\n}');
  const cpp=path.join(dir,'worker.cpp'),exe=path.join(dir,'worker.exe');fs.writeFileSync(cpp,source,{flag:'wx'});
  const names=['native/main.cpp','native/sleep_recovery_auto.h','native/sleep_resume_classification_native.inc','native/sleep_wake_admission.h','native/sleep_power_dispatch.h','native/worker_thread_name.h','native/sleep_steam_command_attempt.h','native/steam_command_disposition.h','native/sleep_fact_log_record.h','native/settings_baseline.h','native/boot_mode_preferences.h','native/sleep_steam_settle.h','native/sleep_steam_input_context.h','native/sleep_recovery_diagnostics.h','deps/json/json.hpp','PowerControl/settings-defaults-v1.json','src/bridge/sleepRecovery.ts','tools/boot_modes_fixture/automaticRecoveryOwner.mjs','tools/boot_modes_fixture/automaticRecoveryWorker.mjs','tools/boot_modes_fixture/automaticRecoveryWorker.cpp.in','tools/fixtures/legion_motion_consumer/extract_main.mjs','tools/fixtures/hc_reviewed_calibration/toolchain.mjs',...apiInputs];
  const inputs=[...new Set(names.map(file=>path.resolve(root,file)))].map(pin);
  write('worker-source-segments.json',{originals,actualBridgeSha256:hash(actualBridge),poolGlobals:{text:globals,sha256:hash(globals)},poolSize:3,handler:{text:registration,sha256:hash(registration)},recoveryHeader:pin(path.join(dir,'worker-recovery.h')),currentAdaptation:'The explicit negative selection omits two currentLocked scope gates. The positive path retains the original expression.',runAdaptation:'Completion destructor observes runQueuedObservation return. The worker compiles the rest of the production recovery header verbatim.',fullNativeMain:false});
  const command=path.join(dir,'worker-compile.cmd');fs.writeFileSync(command,calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat')+'set "CL="\r\nset "_CL_="\r\nset "LINK="\r\nset "_LINK_="\r\ncl.exe /nologo /std:c++20 /EHsc /utf-8 /W4 /permissive- /O2 /DNDEBUG /MD /I"'+root+'/native" /I"'+root+'/deps/json" "'+cpp+'" /Fo"'+dir+'/worker.obj" /Fe"'+exe+'" /sourceDependencies "'+dir+'/worker-dependencies.json"\r\nexit /b %errorlevel%\r\n',{flag:'wx'});
  const execute=(label,program,args,timeout)=>{const started=performance.now(),p=spawnSync(program,args,{cwd:dir,env:bootFixtureChildEnvironment(dir),windowsHide:true,encoding:'utf8',timeout,maxBuffer:16*1024*1024});for(const stream of ['stdout','stderr'])fs.writeFileSync(path.join(dir,label+'.'+stream+'.raw'),p[stream]??'',{flag:'wx'});write(label+'.process.json',{program,args,exitCode:p.status,error:p.error?.message??null,signal:p.signal,elapsedMs:performance.now()-started});assert(!p.error&&!p.signal,label+' did not finish');return p;};
  write('TASK.json',{originalCase:'Decky and wake password startup writes retain boot origin and failed preference save stays visible',selection:'automatic-worker-lifecycle',expectedRows:32,expectedControls:5,expectedSourceNegativeRows:1,poolSize:3,inputs,generated:pin(cpp),scope:'Actual native setter/current/run/tick/shared pool callbacks with inert inspection/helper/report/settings leaves. Real owned pool threads and original bounded join. No installed YMCC, Steam, device or power operation. Lower helper dispatch resources and full sgWorkLoop not accepted.'});
  const build=execute('worker-compile','cmd.exe',['/d','/c',command],30000);
  assert.equal(build.status,0,(build.stdout??'')+(build.stderr??''));
  const raw=path.join(dir,'worker-observations.jsonl');fs.closeSync(fs.openSync(raw,'wx'));
  const p=execute('worker-execute',exe,[root+'/PowerControl/settings-defaults-v1.json',path.join(dir,'api-wire.json'),'worker',raw],12000),actual=JSON.parse(p.stdout);assert.equal(p.status,0,actual.error);assert.equal(actual.status,'PASS');assert.equal(actual.rows.length,32);assert.equal(actual.controls.length,5);
  const exact=new Set(actual.rows.map(x=>[x.mode,x.pause,x.cancel].join('|')));assert.equal(exact.size,32);for(const mode of ['global','xbox','steam','xbox-steam'])for(const pause of ['queued','inspect'])for(const cancel of ['off','power-generation','suspend','exit'])assert(exact.has([mode,pause,cancel].join('|')));
  assert(actual.rows.every(x=>x.callbackReturned&&x.followingSharedWorkCompleted&&x.poolSize===3&&x.helperDispatches===0&&x.inspectLeases===0&&x.reportWrites===0));
  assert.equal(actual.controls[4].threadsSignaled,3);assert.equal(actual.controls[4].detachLogs,0);
  const negativeRaw=path.join(dir,'worker-negative-observations.jsonl');fs.closeSync(fs.openSync(negativeRaw,'wx'));
  const n=execute('worker-negative',exe,[root+'/PowerControl/settings-defaults-v1.json',path.join(dir,'api-wire.json'),'worker-negative',negativeRaw],4000),negative=JSON.parse(n.stdout);assert.equal(n.status,1);assert.equal(negative.error,'expired recovery worker dispatched helper after cancellation');assert.equal(negative.rows.length,1);assert(negative.rows[0].helperDispatches>0);
  for(const item of inputs)assert.equal(pin(item.path).sha256,item.sha256,'Automatic worker source changed during producer '+item.path);
  const result={status:'PASS_SCOPED_AUTOMATIC_WORKER_LIFECYCLE',selection:'automatic-worker-lifecycle',actualRows:32,actualControls:5,sourceNegativeRows:1,sourceNegativeError:negative.error,inputs,generated:pin(cpp),apiWire:pin(path.join(dir,'api-wire.json')),actual:pin(path.join(dir,'worker-execute.stdout.raw')),observations:pin(raw),negative:pin(path.join(dir,'worker-negative.stdout.raw')),negativeObservations:pin(negativeRaw),executable:pin(exe),realRecoverySteamOrSleepOperations:0,fullNativeMain:'NOT_RUN',fullSgWorkLoop:'NOT_RUN',alreadyDispatchedNativeHelper:'NOT_RUN'};write('RESULT.json',result);return result;
}
