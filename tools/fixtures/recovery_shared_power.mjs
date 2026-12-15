import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';
import {extract,sha} from './msi_owned_return_retired_io/source-binding.mjs';
import {cppBlock} from '../ymcc_sim/global/decky-update-recovery/native-source-admission.mjs';
import {assertWorkspaceOutput,committedDeliveryChildEnvironment} from '../ymcc_sim/global/decky-update-recovery/committed-delivery.mjs';
import {calibrationToolchainPreamble} from './hc_reviewed_calibration/toolchain.mjs';
export function prepareRecoveryPublisher(main,classification){
 const bindings=[],parts=[],file='native/main.cpp';
 for(const name of ['PowerResumeBoundary','PowerResumeReadyReceipt'])parts.push({name,code:extract(main,'struct',name,file,bindings)});
 for(const name of ['g_powerResumeReadyMx','g_powerResumeReadyReceipt','g_powerResumeReadyTicket']){
  const rows=[...main.matchAll(new RegExp('^static [^;\\r\\n]+\\b'+name+'[^;\\r\\n]*;','gm'))];assert.equal(rows.length,1,name);
  const [{0:code,index}]=rows,startUtf8Byte=Buffer.byteLength(main.slice(0,index));
  bindings.push({symbol:name,kind:'declaration',file,startUtf8Byte,endUtf8ByteExclusive:startUtf8Byte+Buffer.byteLength(code),sha256:sha(code)});parts.push({name,code});
 }
 const classificationFile='native/sleep_resume_classification_native.inc';
 const state=extract(classification,'struct','SgResumeClassificationState',classificationFile,bindings);
 parts.push({name:'SgResumeClassificationState',code:state});
 for(const name of ['g_sgResumeClassification','g_sgWakeClassificationBlockedGeneration']){
  const rows=[...classification.matchAll(new RegExp('^static [^;\\r\\n]+\\b'+name+'[^;\\r\\n]*;','gm'))];assert.equal(rows.length,1,name);
  const [{0:code,index}]=rows,startUtf8Byte=Buffer.byteLength(classification.slice(0,index));
  bindings.push({symbol:name,kind:'declaration',file:classificationFile,startUtf8Byte,endUtf8ByteExclusive:startUtf8Byte+Buffer.byteLength(code),sha256:sha(code)});parts.push({name,code});
 }
 for(const name of ['sharedSleepWakeClassified','sgResumeClassificationOwned','sgBlockSharedWakeClassification','sgHoldSharedWakeClassification','sgCompleteSharedWakeClassification'])parts.push({name,code:extract(classification,'function',name,classificationFile,bindings)});
 for(const name of ['powerLifecycleMatches','capturePowerResumeBoundary','powerResumeBoundaryCurrent','clearPowerResumeReady','recordPowerResumeReady','readPowerResumeReady','commitPowerResumeGate','readSharedSystemPower','captureRecoveryPowerProjection','recoveryStateCopyText','recoveryStatePublishInto','commitPowerResume'])parts.push({name,code:extract(main,'function',name,file,bindings)});
 const accessor=main.match(/^(?:\[\[maybe_unused\]\] )?static bool captureSharedPowerLifecycle\([^;\r\n]*\{\r?$/m);assert(accessor);const accessorBlock=cppBlock(main,main.indexOf('{',accessor.index),'public Native capture accessor'),accessorCode=main.slice(accessor.index,accessorBlock.end);parts.splice(parts.findIndex(p=>p.name==='readSharedSystemPower')+1,0,{name:'captureSharedPowerLifecycle',code:accessorCode});bindings.push({symbol:'captureSharedPowerLifecycle',kind:'function',file:'native/main.cpp',startUtf8Byte:Buffer.byteLength(main.slice(0,accessor.index)),endUtf8ByteExclusive:Buffer.byteLength(main.slice(0,accessorBlock.end)),sha256:sha(accessorCode)});
 const enumeration=main.match(/^enum class PowerLifecycle\s*:\s*uint8_t\s*\{[^\n]+\};/m);assert(enumeration);
 if(parts.find(p=>p.name==='commitPowerResumeGate').code.includes('g_gamepadUiWakeGeneration')){
  const rows=[...main.matchAll(/^static std::atomic<uint64_t> g_gamepadUiWakeGeneration[^\r\n]+;/gm)];
  assert.equal(rows.length,1,'actual gamepad wake projection storage');
  const [{0:code,index}]=rows,startUtf8Byte=Buffer.byteLength(main.slice(0,index)),symbol='g_gamepadUiWakeGeneration';
  bindings.push({symbol,kind:'declaration',file:'native/main.cpp',startUtf8Byte,endUtf8ByteExclusive:startUtf8Byte+Buffer.byteLength(code),sha256:sha(code)});
  parts.unshift({name:symbol,code});
 }
 return {enumeration:enumeration[0],code:parts.map(p=>p.code).join('\n\n'),bindings,compiledParts:parts.map(p=>({symbol:p.name,sha256:sha(p.code)}))};
}
export function prepareRecoveryPublisherLifecycle(main){const bindings=[],names=['recoveryStateAttachBoundary','recoveryStateRetireBoundary','recoveryStateOwnProcessStartKey','recoveryStatePublisherStart','recoveryStatePublisherStop'],parts=names.map(name=>({name,code:extract(main,'function',name,'native/main.cpp',bindings)}));return {code:parts.map(p=>p.code).join('\n\n'),bindings,compiledParts:parts.map(p=>({symbol:p.name,sha256:sha(p.code)}))};}
export function prepareRecoveryBoundaryWiring(main){
 const bindings=[],parts=['revokeSharedPowerMirrors','closeSharedPowerMirrors'].map(name=>({name,code:extract(main,'function',name,'native/main.cpp',bindings)}));
 const anchor='static ymcc::sleeppower::Dispatch g_sleepPowerDispatch',at=main.indexOf(anchor);assert(at>=0&&main.indexOf(anchor,at+1)<0);
 const block=cppBlock(main,at+anchor.length,'actual Native recovery dispatcher'),initializer=main.slice(block.open,block.end);assert.equal(main[block.end],';');
 const phaseRows=[...main.matchAll(/^([ \t]*)g_powerLifecycle\.store\(PowerLifecycle::(Resuming|Suspending|Suspended), std::memory_order_release\);\r?$/gm)];
 assert.equal(phaseRows.length,10);
 const hooks=phaseRows.map((row,index)=>{const tail=main.slice(row.index+row[0].length).match(/^\r?\n[ \t]*revokeSharedPowerMirrors\(\);/);assert(tail,'Actual original NonReady hook must revoke');const body=row[0]+tail[0];parts.push({name:'nonReady'+index,code:body});return 'static void recoveryActualPhase'+index+'(){\n'+body+'\n}';});
 // The worker can only complete an already revoked Suspending phase.
 const completed=main.match(/PowerLifecycle expected = PowerLifecycle::Suspending;\r?\n\s*g_powerLifecycle\.compare_exchange_strong\(\r?\n\s*expected, PowerLifecycle::Suspended,\r?\n\s*std::memory_order_acq_rel, std::memory_order_acquire\);/g);
 assert.equal(completed?.length,1,'actual conditional suspend completion');parts.push({name:'conditionalSuspendCompletion',code:completed[0]});
 const phaseHooks=hooks.join('\n')+'\nstatic void recoveryActualNonReady(unsigned phase){static void(*const hooks[])()={'+phaseRows.map((_,i)=>'&recoveryActualPhase'+i).join(',')+'};static constexpr unsigned phases[]={'+phaseRows.map(row=>({Resuming:3,Suspending:1,Suspended:2}[row[2]])).join(',')+'};for(unsigned i=0;i!=sizeof(phases)/sizeof(*phases);++i)if(phases[i]==phase){hooks[i]();return;}throw std::runtime_error("unknown fixture Native phase");}\n';
 const code='static void revokeSharedPowerMirrors() noexcept;\n'+phaseHooks+'[[maybe_unused]] static void recoveryActualSuspendCompletion(){\n'+completed[0]+'\n}\nstatic ymcc::sleeppower::RecoveryBoundaryMirror g_recoveryPowerBoundary;\nstatic ymcc::sleeppower::RevocationMirrors g_sharedPowerRevocations;\n'+parts.slice(0,2).map(p=>p.code).join('\n')+'\nstatic std::unique_ptr<ymcc::sleeppower::Dispatch> configuredRecoveryDispatch(){return std::unique_ptr<ymcc::sleeppower::Dispatch>(new ymcc::sleeppower::Dispatch'+initializer+');}\nstatic auto recoveryDispatchStorage=configuredRecoveryDispatch();\n#define g_sleepPowerDispatch (*recoveryDispatchStorage)\n';
 return {code,bindings,compiledParts:[...parts.map(p=>({symbol:p.name,sha256:sha(p.code)})),{symbol:'g_sleepPowerDispatch initializer',sha256:sha(initializer)}]};
}
export function prepareRecoveryFinalGate(service){const matches=[...service.matchAll(/^    ops\.powerDeferred = \[&\]\(\) \{[^\r\n]*\};/gm)];assert.equal(matches.length,1,'Unique original service final power callback');return matches[0][0];}
export function prepareRecoveryTerminateTarget(service){const matches=[...service.matchAll(/^    ops\.terminateTarget = \[&\]\(\) \{[^\r\n]*\};/gm)];assert.equal(matches.length,1,'Unique original service termination callback');return matches[0][0];}
export function recoveryRuntimeScope(behavior){return {realOsSleep:false,installedApplicationTerminated:false,productAppSpawnMocked:true,nativeDeviceAndSteamTerminalsInert:true,ownedChildrenStarted:behavior?.actualGuardChildrenStarted??0,ownedChildrenReturned:behavior?.actualGuardChildrenReturned??0,realOwnedTerminationApiCalls:behavior?.guardKernelCalls??0,legacyNativeMockFlagSupersededForOwnedChildCases:(behavior?.actualGuardChildrenStarted??0)>0};}
export function runRecoverySharedPower({repo,out,selectedCase=null,storageInputs=[]}){
 const inherited=process.env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS;
 const deadline=inherited===undefined?Infinity:Number(inherited);
 assert(inherited===undefined||(/^[1-9]\d*$/.test(inherited)&&Number.isSafeInteger(deadline)),'RECOVERY_POWER_INVALID_DEADLINE');
 const stageTimeout=cap=>{
  const remaining=deadline-Date.now();
  assert(remaining>0,'RECOVERY_POWER_DEADLINE_EXHAUSTED');
  return Math.min(cap,remaining);
 };
 stageTimeout(1);
 assert(out,'RECOVERY_POWER_FRESH_OUTPUT_REQUIRED');
 out=path.resolve(out);
 assertWorkspaceOutput(out);
 assert(!fs.existsSync(out),'RECOVERY_POWER_FRESH_OUTPUT_REQUIRED');
 const caseFile='tools/fixtures/recovery_shared_power_cases.h';
 const started=performance.now(),files=['native/main.cpp','native/recovery_service.cpp','native/sleep_resume_classification_native.inc','native/recovery_power_projection.h','native/recovery_resume_commit.h','native/recovery_state_publisher.h','native/recovery_power_boundary.h','native/sleep_power_revocation.h','native/recovery_ui_progress.h','native/sleep_power_state.h','native/sleep_power_dispatch.h','native/process_efficiency.h','native/process_handle_inheritance.h','deps/json/json.hpp','tools/recovery_ui_progress_win32_selftest.cpp','tools/fixtures/recovery_shared_power_cases.h','tools/fixtures/recovery_shared_power.mjs','tools/fixtures/msi_owned_return_retired_io/source-binding.mjs','tools/fixtures/hc_reviewed_calibration/toolchain.mjs','tools/ymcc_sim/global/decky-update-recovery/committed-delivery.mjs'];
 const caseBytes=fs.readFileSync(path.join(repo,caseFile)),template=caseBytes.toString('utf8'),all=[...template.matchAll(/cases.emplace_back\("([^"]+)"/g)].map(m=>m[1]);assert(all.length>0&&new Set(all).size===all.length);
 const suffix=selectedCase?.startsWith('from:'),name=suffix?selectedCase.slice(5):selectedCase;
 const pair=selectedCase==='missed-resume-pair'?['missed-resume-uses-current-native-commit','old-commit-cannot-release-current-suspend']:null;
 assert(pair?pair.every(id=>all.includes(id)):selectedCase===null||all.includes(name),'UNKNOWN_RECOVERY_SHARED_POWER_CASE');
 const selected=pair??(selectedCase===null?all:suffix?all.slice(all.indexOf(name)):[name]);
 const bytes=new Map([...files,...storageInputs].map(p=>{stageTimeout(1);return [p,p===caseFile?caseBytes:fs.readFileSync(path.join(repo,p))];}));
 stageTimeout(1);
 assertWorkspaceOutput(out);
 fs.mkdirSync(out,{recursive:true});const save=(n,v)=>fs.writeFileSync(path.join(out,n),typeof v==='string'||Buffer.isBuffer(v)?v:JSON.stringify(v,null,2)+'\n',{flag:'wx'}),prepared=prepareRecoveryPublisher(bytes.get('native/main.cpp').toString('utf8'),bytes.get('native/sleep_resume_classification_native.inc').toString('utf8'));save('recovery-main-publisher.generated.h',prepared.code);save('recovery-power-enum.generated.h',prepared.enumeration);const lifecycle=prepareRecoveryPublisherLifecycle(bytes.get('native/main.cpp').toString('utf8'));save('recovery-publisher-lifecycle.generated.h',lifecycle.code);const boundaryWiring=prepareRecoveryBoundaryWiring(bytes.get('native/main.cpp').toString('utf8'));save('recovery-boundary-wiring.generated.h',boundaryWiring.code);const finalGate=prepareRecoveryFinalGate(bytes.get('native/recovery_service.cpp').toString('utf8'));save('recovery-final-gate.generated.h',finalGate);const terminateTarget=prepareRecoveryTerminateTarget(bytes.get('native/recovery_service.cpp').toString('utf8'));save('recovery-terminate-target.generated.h',terminateTarget);
 save('TASK.json',{canonicalId:'plugins.decky-update-recovery',selection:'recovery-shared-power-only',selectedCase,selectedCases:selected,sourceHashes:[...bytes].map(([relative,b])=>({relative,bytes:b.length,sha256:sha(b)})),bindings:[...prepared.bindings,...lifecycle.bindings,...boundaryWiring.bindings],compiledParts:[...prepared.compiledParts,...lifecycle.compiledParts,...boundaryWiring.compiledParts],boundaryWiringSha256:sha(boundaryWiring.code),lifecycleSha256:sha(lifecycle.code),compiledSource:path.join(repo,'tools/recovery_ui_progress_win32_selftest.cpp'),compiledSha256:sha(bytes.get('tools/recovery_ui_progress_win32_selftest.cpp')),generatedSha256:sha(prepared.code),enumSha256:sha(prepared.enumeration),finalGateSha256:sha(finalGate),terminateTargetSha256:sha(terminateTarget),fullOriginalServiceIncluded:true,fullOriginalMainPublisherAndSharedRead:true,productAppKillSpawnInert:true,nativeDeviceAndSteamTerminalsInert:true,ownedChildKernelTerminationAvailable:true,noPhysicalSleep:true});
 const q=s=>{assert(!/["%\r\n]/.test(s));return '"'+s+'"';},vc=process.env.YMCC_VCVARS64??'C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat',exe=path.join(out,'fixture.exe');
 save('build.cmd',calibrationToolchainPreamble(vc,{boundInheritedPath:true})+'set VSLANG=1033\r\ncl /nologo /std:c++20 /utf-8 /EHsc /W4 /WX /permissive- /sdl /O2 /MT /DYMCC_RECOVERY_POWER_PROJECTION_FIXTURE /D_WIN32_WINNT=0x0A00 /DWINVER=0x0A00 /I'+q(out)+' /I'+q(path.join(repo,'deps/json'))+' /I'+q(path.join(repo,'native'))+' '+q(path.join(repo,'tools/recovery_ui_progress_win32_selftest.cpp'))+' /Fo'+q(path.join(out,'fixture.obj'))+' /Fe'+q(exe)+' /sourceDependencies '+q(path.join(out,'dependencies.json'))+' /link /VERBOSE:LIB user32.lib shell32.lib ole32.lib powrprof.lib iphlpapi.lib\r\nexit /b %errorlevel%\r\n');
 const childEnv=committedDeliveryChildEnvironment(out);
 const processes=[],call=(name,program,args,cap)=>{const timeout=stageTimeout(cap),at=performance.now(),r=spawnSync(program,args,{cwd:out,env:childEnv,encoding:'utf8',windowsHide:true,timeout,maxBuffer:8*1024*1024}),row={name,program,args,pid:r.pid,exitCode:r.status,error:r.error?.message,signal:r.signal,timeoutMs:timeout,elapsedMs:performance.now()-at};save(name+'-PROCESS.json',row);save(name+'.stdout.log',r.stdout??'');save(name+'.stderr.log',r.stderr??'');processes.push(row);assert(!r.error&&!r.signal,'RECOVERY_POWER_PROCESS_INTERRUPTED');return r;};
 assert.equal(call('compile',process.env.ComSpec??'C:/Windows/System32/cmd.exe',['/d','/c',path.join(out,'build.cmd')],60000).status,0,'RECOVERY_POWER_COMPILE_FAILED');const execution=call('execute',exe,selectedCase?[selectedCase]:[],60000);assert([0,1,2].includes(execution.status));const behavior=execution.status===2?null:JSON.parse(execution.stdout);if(execution.status===0)assert.deepEqual(behavior.cases,selected);const result={canonicalId:'plugins.decky-update-recovery',selection:'recovery-shared-power-only',selectedCase,behavior,passed:execution.status===0,processes,elapsedMs:performance.now()-started,defaultParentExecuted:false,executionScope:recoveryRuntimeScope(behavior)};save('RESULT.json',result);if(execution.status!==0)process.exitCode=execution.status;console.log(JSON.stringify({passed:result.passed,cases:behavior?.cases.length,assertions:behavior?.assertions,failures:behavior?.failures}));return result;
}
