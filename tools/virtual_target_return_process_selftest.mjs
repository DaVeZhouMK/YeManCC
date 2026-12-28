import {returnLeafHeaders} from './fixtures/virtual_return_replay.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {runReturnReplay,prepareLeafReplay,returnSourceCopier,saveReturnLog,leafInputVerifier} from './fixtures/virtual_return_replay.mjs';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const args=process.argv.slice(2);
import {pinReturnProcessBuild} from './fixtures/baseline_build_storage.mjs';
const transient=args.length===1&&args[0]==='--workspace-process-replay';
assert(transient||(args.length===4&&args[0]==='--out'&&args[2]==='--toolchain'&&path.isAbsolute(args[1])&&path.isAbsolute(args[3])),
  'Use --out ABS_FRESH_PRIVATE_DIRECTORY --toolchain ABS_CAPTURED_TOOLCHAIN_DIRECTORY or --workspace-process-replay');
if(transient)args[0]='--workspace-msvc';
await runReturnReplay(repo,args,true,execute);
async function execute(spawnSync,confirm){
const {out,toolchain,env,cl,dump,byTool,toolInputs,hash,read,save,identity,inventory}=await prepareLeafReplay(repo,args,transient);
const copySource=returnSourceCopier(out);
const leafHeaders=returnLeafHeaders(out,transient,copySource);
const relativeSources=['tools/fixtures/virtual_return_replay.mjs','tools/fixtures/native_slot_sampler.mjs','native/virtual_target_return_process.h','native/virtual_target_return_record.h','deps/json/json.hpp',
  'tools/virtual_target_return_process_selftest.mjs','tools/fixtures/virtual_target_return_process/fixture.cpp','tools/fixtures/virtual_target_return_process/README.md'];
const sources=relativeSources.map(relative=>({relative,...identity(path.join(repo,relative))}));
fs.mkdirSync(path.join(out,'sources'));
for(const source of sources){source.snapshot=path.join(out,'sources',path.basename(source.path));copySource(source.path,source.snapshot,source.sha256);}
save(path.join(out,'SOURCES.json'),{sources,tools:toolInputs,toolchainReference:toolchain});
// Extend the existing leaf's positive/semantic-fault run; no additional parent gate.
const requiredCensusCases=[
  'controlled/census-open-denied-pid-reused','controlled/census-open-denied-pid-absent',
  'controlled/census-same-birth-alive','controlled/census-truncated-after-target-and-self',
  'controlled/census-missing-self','controlled/census-three-retries-exhausted',
  'controlled/census-returned-size-above-budget','controlled/census-negative-status-with-valid-payload',
  'real/census-open-denied-private-child'
];
const variants=[
  {name:'Release',flags:['/O2']},
  {name:'Checked',flags:['/Od','/RTC1']},
  {name:'negative-access-denial-as-dead',before:'return {State::Unknown, Reason::OpenFailed, failure};',after:'return {State::Dead, Reason::OpenFailed, failure};',requiredCase:'controlled/open-access-denied'},
  {name:'negative-pid-reuse-as-alive',before:'return {State::Dead, Reason::PidReused, ERROR_SUCCESS};',after:'return {State::Alive, Reason::PidReused, ERROR_SUCCESS};',requiredCase:'controlled/pid-reuse'},
  {name:'negative-terminal-as-alive',before:'if(waited == WAIT_OBJECT_0) return {State::Dead, Reason::MatchingExited, ERROR_SUCCESS};',after:'if(waited == WAIT_OBJECT_0) return {State::Alive, Reason::MatchingExited, ERROR_SUCCESS};',requiredCase:'real/probe-exited'},
  {name:'negative-uncertain-wait-as-dead',before:'if(waited == WAIT_FAILED) return {State::Unknown, Reason::WaitFailed, GetLastError()};',after:'if(waited == WAIT_FAILED) return {State::Dead, Reason::WaitFailed, GetLastError()};',requiredCase:'controlled/wait-error'},
  {name:'negative-census-live-as-dead',before:'result.state=targetSeen&&targetMatches?State::Alive:State::Dead;',after:'result.state=State::Dead;',requiredCase:'controlled/census-same-birth-alive'},
  {name:'negative-census-without-self-proof',before:'if(!selfSeen) {result.reason=Reason::CensusSelfUnproven;',after:'if(!selfSeen && self->creationTime.empty()) {result.reason=Reason::CensusSelfUnproven;',requiredCase:'controlled/census-missing-self'},
  {name:'negative-census-short-circuit-scan',before:'if(row.nextEntryOffset==0)break;',after:'if(row.nextEntryOffset==0 || (selfSeen&&targetSeen))break;',requiredCase:'controlled/census-truncated-after-target-and-self'},
  {name:'negative-census-fourth-query',before:'constexpr unsigned maxAttempts=3;',after:'constexpr unsigned maxAttempts=4;',requiredCase:'controlled/census-three-retries-exhausted'},
  {name:'negative-census-parse-failed-query',before:'if(status<0) {result.reason=Reason::CensusQueryFailed;',after:'if(status<0 && returned==0) {result.reason=Reason::CensusQueryFailed;',requiredCase:'controlled/census-negative-status-with-valid-payload'},
  {name:'negative-probe-handle-leak',before:'~OwnedHandle() { if(value) CloseHandle(value); }',after:'~OwnedHandle() { }',requiredCase:'real/probe-handle-count'}
];
const results=[],boundInputs=new Map();
const inputVerifier=leafInputVerifier(identity,byTool,boundInputs);
try{
  for(const variant of variants){
    const dir=path.join(out,variant.name);fs.mkdirSync(dir);
    const generated=[];
    for(const source of sources.filter(s=>!s.relative.endsWith('.mjs')&&!s.relative.endsWith('.md'))){
      const file=leafHeaders.materialize(source,dir);
      if(variant.before&&source.relative==='native/virtual_target_return_process.h'){
        const text=fs.readFileSync(file,'utf8');assert.equal(text.split(variant.before).length,2,'exact semantic fault anchor');fs.writeFileSync(file,text.replace(variant.before,variant.after));
      }
      generated.push({...identity(file),origin:source.path,originalSha256:source.sha256});
    }
    save(path.join(dir,'GENERATED.json'),{inputs:generated,semanticFault:variant.before?variant:null});
    const exe=path.join(dir,'ProcessIdentityFixture.exe');
    const command=['/nologo','/std:c++20','/utf-8','/EHsc','/MT','/W4','/WX','/DUNICODE','/D_UNICODE',...(variant.flags??['/O2']),
      '/sourceDependencies',path.join(dir,'dependencies.json'),path.join(dir,'fixture.cpp'),'/I'+dir,...leafHeaders.includes,
      '/Fo'+path.join(dir,'fixture.obj'),'/Fe'+exe,'/link','/VERBOSE:LIB'];
    const built=spawnSync(cl,command,{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:16*1024*1024});
    const buildLog=(built.stdout??'')+(built.stderr??'');saveReturnLog(path.join(dir,'build.log'),buildLog);
    save(path.join(dir,'COMMAND.json'),{executable:cl,arguments:command,exit:built.status,error:built.error?.message??null});
    assert.equal(built.status,0,'actual compilation failed: '+path.join(dir,'build.log'));
    const dependency=read(path.join(dir,'dependencies.json'));
    const byGenerated=new Map(generated.map(f=>[path.resolve(f.path).toLowerCase(),f]));
    const actualInputs=[dependency.Data.Source,...dependency.Data.Includes].map(file=>{
      const key=path.resolve(file).toLowerCase(),binding=inputVerifier.verify(file,byGenerated);
      return{path:file,sha256:binding.sha256,scope:byGenerated.has(key)?'frozen actual source':transient?'workspace SDK prebound':'captured toolchain'};
    });
    leafHeaders.verify(actualInputs,byGenerated);
    const libraryPaths=[...new Set([...buildLog.matchAll(/([A-Za-z]:[\\/][^\r\n]*?\.lib)(?=[:\s(]|$)/gi)].map(m=>m[1].trim()))];
    assert(libraryPaths.length>=3,'verbose linker inputs must be observable');
    const libraries=libraryPaths.map(file=>inputVerifier.verify(file));
    const imports=spawnSync(dump,['/imports',exe],{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:10000});
    saveReturnLog(path.join(dir,'imports.log'),(imports.stdout??'')+(imports.stderr??''));assert.equal(imports.status,0,'actual PE imports inspection');
    const dlls=[...new Set([...imports.stdout.matchAll(/^\s+([A-Za-z0-9_.-]+\.dll)\s*$/gm)].map(m=>m[1].toLowerCase()))];
    assert.deepEqual(dlls,['kernel32.dll'],'fixture has no statically imported controller or device libraries');
    const executableIdentity=identity(exe);
    save(path.join(dir,'COMPILE-CLOSURE.json'),{compiler:identity(cl),binary:executableIdentity,inputs:actualInputs,libraries,staticImportedDlls:dlls,runtimeModuleLoadingTraced:false});
    const linked=transient?pinReturnProcessBuild(dir):null;
    if(linked){
      assert.equal(linked.executableSha256,executableIdentity.sha256);
      linked.releaseObject();
    }
    const ran=spawnSync(exe,[path.join(dir,'RESULT.json')],{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:45000,maxBuffer:4*1024*1024},'process');
    saveReturnLog(path.join(dir,'run.log'),(ran.stdout??'')+(ran.stderr??''));
    assert(fs.existsSync(path.join(dir,'RESULT.json')),'fixture must produce a terminal result');
    assert.equal(hash(exe),executableIdentity.sha256,'executed binary did not change');
    const result=read(path.join(dir,'RESULT.json'));
    confirm(result);
    assert(result.productOrSteamRun===false&&result.deviceOperations===0&&result.productRuntimeIntegrated===false);
    assert(!result.failures.some(f=>'exception' in f),variant.name+': exception is not semantic proof: '+JSON.stringify(result.failures.find(f=>'exception' in f)));
    if(variant.before){assert.equal(ran.status,1,'semantic fault must compile and fail original assertions without crashing');assert(result.failures.some(f=>f.case===variant.requiredCase),'semantic fault must hit intended original case');}
    else{
      assert.equal(ran.status,0,'actual fixture assertions failed: '+path.join(dir,'RESULT.json'));assert(result.pass);
      for(const name of requiredCensusCases)assert(result.cases.some(c=>c.name===name&&c.passed),'required actual census case: '+name);
      const realCensus=result.observations.find(o=>o.basis==='real-ntquery-system-process-information');
      assert(realCensus&&realCensus.state==='alive'&&realCensus.censusRows>=2&&realCensus.censusAttempts>=1&&realCensus.censusAttempts<=3,
        'positive must actually delegate NtQuerySystemInformation and parse a real complete snapshot for its private child');
    }
    const receipt={variant:variant.name,positive:!variant.before,pass:variant.before?ran.status===1:result.pass,
      cases:result.caseCount,assertions:result.assertions,
      censusCases:result.cases.filter(c=>c.name.includes('/census-')).length,
      realCensus:result.observations.find(o=>o.basis==='real-ntquery-system-process-information')??null,
      failureCount:result.failures.length,requiredCase:variant.requiredCase??null,
      compilerInputs:actualInputs.length,linkerLibraries:libraries.length,binary:executableIdentity,result:identity(path.join(dir,'RESULT.json'))};
    if(linked)linked.retire(false);
    results.push(receipt);console.log(JSON.stringify(receipt));
  }
  if(transient){inventory.verify();leafHeaders.finish(sources,variants);}
  const drift=[...sources,...toolInputs,...boundInputs.values()].filter(s=>!fs.existsSync(s.path)||hash(s.path)!==s.sha256);
  assert.equal(drift.length,0,'actual sources/tools/dependencies changed during execution');
  const result={pass:true,status:'PROCESS_IDENTITY_LEAF_VERIFIED_RUNTIME_NOT_INTEGRATED',createdAt:new Date().toISOString(),sources,tools:toolInputs,
    variants:results,...(transient?{workspaceToolchain:toolchain}:{capturedToolchain:toolchain}),sourceCurrent:true,boundToolchainInputs:[...boundInputs.values()],
    scope:{realPrivateProcessCaptureAliveExit:true,parentExitDoesNotEndWorker:true,realBorrowedEventRejected:true,realHandleCountChecked:true,
      pidReuse:'controlled Win32 creation-time fault, not observed OS PID reuse',openAccessDenial:'controlled OpenProcess fault; actual restricted-handle capture also exercised',
      realSystemProcessCensusForPrivateChild:true,censusAbiAndMalformedInputs:'controlled independently encoded snapshot bytes',
      boundedCensus:'at most 3 calls, 64KiB initial, 8MiB maximum; exact class 5 and self birth guard',
      ntstatusDiagnostic:'raw last status stored separately from Win32 error and original direct error',
      checkedConfiguration:'/Od /RTC1 /MT; not an arithmetic-overflow sanitizer',productOrHostExecuted:false,deviceServiceDriverOrSteamOperations:false,
      runtimeIntegrated:false,physicalHardwareAccepted:false,wholeGoalComplete:false}};
  save(path.join(out,'RESULT.json'),result);console.log(JSON.stringify({pass:true,variants:results.length,positive:2,semanticFaults:variants.length-2,out}));
}catch(error){save(path.join(out,'FAILURE.json'),{pass:false,message:error.message,stack:error.stack,completedVariants:results,wholeGoalComplete:false});throw error;}
}
