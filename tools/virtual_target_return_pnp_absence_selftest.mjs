import {returnLeafHeaders} from './fixtures/virtual_return_replay.mjs';
import {pnpSequence,bindHistoricalSdk} from './fixtures/virtual_target_return_pnp_absence/verify.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {saveReturnLog,returnSourceCopier,runReturnReplay,prepareLeafReplay,leafInputVerifier} from './fixtures/virtual_return_replay.mjs';
import {pinPnpAbsenceBuild} from './fixtures/baseline_build_storage.mjs';
import {fileURLToPath} from 'node:url';

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const args=process.argv.slice(2);
const transient=args[0]==='--workspace-msvc';
await runReturnReplay(repo,args,true,execute);
async function execute(spawnSync){
assert(args.length===4&&args[0]==='--out'&&args[2]==='--toolchain'&&path.isAbsolute(args[1])&&path.isAbsolute(args[3]),
  'Use --out ABS_FRESH_PRIVATE_DIRECTORY --toolchain ABS_CAPTURED_TOOLCHAIN_DIRECTORY');
const {out,toolchain,env,cl,dump,byTool,toolInputs,inventory,hash,read,save,identity}=await prepareLeafReplay(repo,args,transient);
const copySource=returnSourceCopier(out);
const leafHeaders=returnLeafHeaders(out,transient,copySource);
const historical=path.join(repo,'tools/ymcc_sim/global/controller-pnp-absence/toolchain-inputs.json');
if(transient)toolInputs.push(identity(historical));
const compareSdk=transient?bindHistoricalSdk(read(historical),toolchain,byTool):null;
const runtime='native/virtual_target_return_cold_runtime.h';
const relativeSources=[runtime,'tools/fixtures/virtual_target_return_pnp_absence/verify.mjs','native/virtual_target_return_pnp_absence.h','native/virtual_target_return_record.h','deps/json/json.hpp',
  'tools/virtual_target_return_pnp_absence_selftest.mjs','tools/fixtures/virtual_target_return_pnp_absence/fixture.cpp','tools/fixtures/virtual_target_return_pnp_absence/README.md','InputHost/Program.cs'];
const sources=relativeSources.map(relative=>({relative,...identity(path.join(repo,relative))}));
fs.mkdirSync(path.join(out,'sources'));
for(const source of sources){source.snapshot=path.join(out,'sources',path.basename(source.path));copySource(source.path,source.snapshot,source.sha256);}
save(path.join(out,'SOURCES.json'),{sources,tools:toolInputs,toolchainReference:toolchain});

function hostRules(text){
 const names=['IsHidMaestroPrimaryRoot','IsSteamDeckCompositeHardwareId','IsHidMaestroXboxCompanionRoot'];
 return names.map(name=>{const start=text.indexOf('    private static bool '+name+'(');assert(start>=0,'Actual Host family rule '+name);let end;if(name==='IsSteamDeckCompositeHardwareId'){end=text.indexOf('\n    }',start);assert(end>start);end+=6;}else{end=text.indexOf(';',start);assert(end>start);++end;}const code=text.slice(start,end);return{name,code,sha256:crypto.createHash('sha256').update(code).digest('hex')};});
}
const hostSource=sources.find(x=>x.relative==='InputHost/Program.cs'),selectedHostRules=hostRules(fs.readFileSync(hostSource.snapshot,'utf8'));
save(path.join(out,'HOST-MATCHING-REFERENCE.json'),{source:hostSource,selectedHostRules,scope:'Read-only Host match reference; no Host runtime execution or whole-Host acceptance'});
// Compile the actual local bus predicate against controlled CM leaves.
const runtimeSource=sources.find(row=>row.relative===runtime);
const body=fs.readFileSync(runtimeSource.snapshot,'utf8');
const start='return verifyWithPolicy(knownIds,reader,FamilyPolicy::AllSupported,recordedRoot,';
assert.equal(body.split(start).length,2,'unique Deck bus predicate');
const tail=body.split(start)[1],end=tail.indexOf('\n        });');
assert(end>0&&end<1100&&tail.startsWith('[](DEVINST root){'),'Deck predicate boundary');
const predicate=tail.slice(0,end)+'\n        }';
assert.deepEqual([...predicate.matchAll(/\b(\w+)\s*\(/g)].map(m=>m[1]),
 ['CM_Get_Parent','CM_Get_Device_IDW','hidHideUpper','W2U','starts_with','CM_Get_Parent','CM_Get_Device_IDW','hidHideUpper','W2U','starts_with']);
const deckCase='neptune/only-exact-local-composite-can-be-excluded';
const variants=[
  {name:'Release',flags:['/O2']},
  {name:'Checked',flags:['/Od','/RTC1']},
  {name:'negative-deck-skip-ancestry',before:'folded==localRoot && localBus(info.DevInst);',after:'folded==localRoot;',requiredCase:deckCase,requiredMessage:'unverified USB ancestry'},
  {name:'negative-enum-error-absent',before:'return finish({State::Unknown,Reason::EnumerationFailed,scanned,error});',after:'return finish({State::Absent,Reason::EnumerationFailed,scanned,error});',requiredCase:'enumeration/error-before-first'},
  {name:'negative-property-error-absent',before:'return finish({State::Unknown,Reason::HardwareIdsReadFailed,scanned,0,property});',after:'return finish({State::Absent,Reason::HardwareIdsReadFailed,scanned,0,property});',requiredCase:'property/read-error'},
  {name:'negative-observed-id-authority-alphabet',before:'if(!leafDetail::observedInstance(observed)){',after:'if(!ymcc::targetReturn::detail::instance(leafDetail::instanceUtf8(observed))){',requiredCase:'id/opaque-colon-before-live-target'},
  {name:'negative-forget-family',before:'if(family)return finish({State::Present,Reason::SupportedFamilyPresent,scanned});',after:'if(family)return finish({State::Absent,Reason::SupportedFamilyPresent,scanned});',requiredCase:'family/new-epoch-0'},
  {name:'negative-ps-unclassified-absent',before:'if(profileUnknown)return finish({State::Unknown,Reason::UnclassifiedProfileRoot,scanned});',after:'if(profileUnknown)return finish({State::Absent,Reason::UnclassifiedProfileRoot,scanned});',requiredCase:'ps/unclassified-generic-root'}
];
const results=[],boundInputs=new Map(),sequence=pnpSequence(out);
const inputVerifier=leafInputVerifier(identity,byTool,boundInputs);
try{
  for(const variant of variants){
    const dir=path.join(out,variant.name);fs.mkdirSync(dir);
    const projection=path.join(dir,'deck-bus.inc');
    fs.writeFileSync(projection,predicate,{flag:'wx'});
    const generated=[{...identity(projection),origin:runtimeSource.path,originalSha256:runtimeSource.sha256}];
    for(const source of sources.filter(s=>s.relative!==runtime&&!s.relative.endsWith('.mjs')&&!s.relative.endsWith('.md')&&!s.relative.endsWith('.cs'))){
      const file=leafHeaders.materialize(source,dir);
      if(variant.before&&source.relative==='native/virtual_target_return_pnp_absence.h'){
        const text=fs.readFileSync(file,'utf8');assert.equal(text.split(variant.before).length,2,'exact semantic fault anchor');fs.writeFileSync(file,text.replace(variant.before,variant.after));
      }
      generated.push({...identity(file),origin:source.path,originalSha256:source.sha256});
    }
    save(path.join(dir,'GENERATED.json'),{inputs:generated,semanticFault:variant.before?variant:null});
    const exe=path.join(dir,'PnpAbsenceFixture.exe');
    const importLibrary=path.join(dir,'PnpAbsenceFixture.lib');
    const command=['/nologo','/std:c++20','/utf-8','/EHsc','/MT','/W4','/WX','/DUNICODE','/D_UNICODE',...(variant.flags??['/O2']),
      '/sourceDependencies',path.join(dir,'dependencies.json'),path.join(dir,'fixture.cpp'),'/I'+dir,...leafHeaders.includes,
      '/Fo'+path.join(dir,'fixture.obj'),'/Fe'+exe,'/link','/VERBOSE:LIB','/IMPLIB:'+importLibrary,'cfgmgr32.lib','setupapi.lib'];
    const built=spawnSync(cl,command,{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:16*1024*1024});
    const buildLog=(built.stdout??'')+(built.stderr??'');saveReturnLog(path.join(dir,'build.log'),buildLog);
    save(path.join(dir,'COMMAND.json'),{executable:cl,arguments:command,exit:built.status,error:built.error?.message??null});
    if(transient&&built.status!==0)console.error(buildLog.slice(0,1600));
    assert.equal(built.status,0,'actual compilation failed: '+path.join(dir,'build.log'));
    const dependency=read(path.join(dir,'dependencies.json'));
    const byGenerated=new Map(generated.map(f=>[path.resolve(f.path).toLowerCase(),f]));
    const actualInputs=[dependency.Data.Source,...dependency.Data.Includes].map(file=>{
      const key=path.resolve(file).toLowerCase(),binding=inputVerifier.verify(file,byGenerated);
      return{path:file,sha256:binding.sha256,scope:byGenerated.has(key)?'frozen actual source':transient?'workspace SDK prebound':'captured toolchain'};
    });
    assert(actualInputs.some(row=>path.basename(row.path)==='deck-bus.inc'),'actual Deck predicate missing');
    leafHeaders.verify(actualInputs,byGenerated);
    const libraryPaths=[...new Set([...buildLog.matchAll(/([A-Za-z]:[\\/][^\r\n]*?\.lib)(?=[:\s(]|$)/gi)].map(m=>m[1].trim()))];
    assert(fs.existsSync(importLibrary),'compile-only export produces its named import-library output');
    const actualLibraryInputs=libraryPaths.filter(file=>path.resolve(file).toLowerCase()!==path.resolve(importLibrary).toLowerCase());
    assert(actualLibraryInputs.length>=3,'verbose linker inputs must be observable');
    const libraries=actualLibraryInputs.map(file=>inputVerifier.verify(file));
    const imports=spawnSync(dump,['/imports',exe],{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:10000});
    saveReturnLog(path.join(dir,'imports.log'),(imports.stdout??'')+(imports.stderr??''));assert.equal(imports.status,0,'actual PE imports inspection');
    const dlls=[...new Set([...imports.stdout.matchAll(/^\s+([A-Za-z0-9_.-]+\.dll)\s*$/gm)].map(m=>m[1].toLowerCase()))];
    assert.deepEqual([...dlls].sort(),['cfgmgr32.dll','kernel32.dll','setupapi.dll'],'only read-only SetupAPI/CM ABI plus Win32/CRT imports; no controller SDK');
    const exports=spawnSync(dump,['/exports',exe],{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:10000});
    saveReturnLog(path.join(dir,'exports.log'),(exports.stdout??'')+(exports.stderr??''));assert.equal(exports.status,0);
    assert(exports.stdout.includes('productionPnpAbsenceCompileOnly'),'real ProductionReader is actually compiled and retained as an uncalled export');
    assert(exports.stdout.includes('productionPnpPsProfileCompileOnly'),'real PS ProductionReader API is actually compiled and retained as an uncalled export');
    const executableIdentity=identity(exe);
    save(path.join(dir,'COMPILE-CLOSURE.json'),{compiler:identity(cl),binary:executableIdentity,generatedImportLibrary:identity(importLibrary),inputs:actualInputs,libraries,staticImportedDlls:dlls,runtimeModuleLoadingTraced:false});
    const linked=transient?pinPnpAbsenceBuild(dir):null;
    if(linked){
      assert.equal(linked.executableSha256,executableIdentity.sha256);
      linked.releaseObject();
    }
    const runArguments=[path.join(dir,'RESULT.json'),...(variant.before?[variant.requiredCase]:[])];
    const ran=spawnSync(exe,runArguments,{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:45000,maxBuffer:4*1024*1024});
    saveReturnLog(path.join(dir,'run.log'),(ran.stdout??'')+(ran.stderr??''));
    assert(fs.existsSync(path.join(dir,'RESULT.json')),'fixture must produce a terminal result');
    assert.equal(hash(exe),executableIdentity.sha256,'executed binary did not change');
    const result=read(path.join(dir,'RESULT.json'));
    assert(!result.failures.some(f=>'exception' in f),'Scenario exceptions are not semantic evidence');
    if(!variant.before){
      const bus=result.cases.filter(c=>c.case==='neptune/production-bus-predicate');
      assert(bus.length===1&&bus[0].pass&&bus[0].checks===40,'Missing Deck bus decisions');
      const deck=result.cases.filter(c=>c.case===deckCase);
      assert(deck.length===1&&deck[0].pass&&deck[0].checks>=8,'Missing Steam Deck composite checks');
    }
    if(variant.requiredMessage)assert(result.failures.some(f=>f.case===deckCase&&f.message===variant.requiredMessage),
      'Skipping local bus verification must fail the original ancestry assertion');
    assert.equal(result.caseCount,result.cases.length,'terminal count matches the actual case list');
    if(variant.before){
      assert.equal(ran.status,1,'semantic fault must compile and fail original assertions without crashing');
      assert.equal(result.pass,false,'semantic fault must preserve the failing fixture result');
      assert.equal(result.caseFilter,variant.requiredCase,'fixture received the exact semantic case selector');
      assert.equal(result.caseCount,1,'semantic fault executes only its required case');
      assert.deepEqual(result.cases.map(c=>c.case),[variant.requiredCase],'semantic fault actual case set is exact');
      assert.equal(result.cases[0].pass,false,'the selected original assertions reject the semantic fault');
      assert(result.failures.some(f=>f.case===variant.requiredCase),'semantic fault must hit intended original case');
    }
    else{assert.equal(ran.status,0,'actual fixture assertions failed: '+path.join(dir,'RESULT.json'));assert(result.pass);assert.equal(result.caseFilter,null,'Release/Checked run the complete original and PS case set');}
    const receipt={variant:variant.name,positive:!variant.before,pass:variant.before?ran.status===1:result.pass,
      cases:result.caseCount,assertions:result.assertions,failureCount:result.failures.length,requiredCase:variant.requiredCase??null,
      compilerInputs:actualInputs.length,linkerLibraries:libraries.length,binary:executableIdentity,result:identity(path.join(dir,'RESULT.json'))};
    sequence.accept(receipt);
    if(linked)linked.retire(false);
    results.push(receipt);console.log(JSON.stringify(receipt));
  }
  console.log(JSON.stringify({verifiedRawVariants:sequence.finish()}));
  if(transient){inventory.verify();leafHeaders.finish(sources,variants);}
  console.log(JSON.stringify({inputReads:inputVerifier.summary()}));
  const sdkOverlap=compareSdk?.(boundInputs);
  if(transient)console.log(JSON.stringify({sdkOverlap}));
  const hostNow=hostRules(fs.readFileSync(hostSource.path,'utf8'));assert.deepEqual(hostNow,selectedHostRules,'Selected Host family rules changed');
  const drift=[...sources.filter(s=>s.relative!=='InputHost/Program.cs'),...toolInputs,...boundInputs.values()].filter(s=>!fs.existsSync(s.path)||hash(s.path)!==s.sha256);
  assert.equal(drift.length,0,'actual sources/tools/dependencies changed during execution');
  const result={pass:true,status:'BOUNDED_PNP_ABSENCE_FAKE_READER_VERIFIED_RUNTIME_NOT_INTEGRATED',createdAt:new Date().toISOString(),sources,tools:toolInputs,
    variants:results,sdkOverlap,...(transient?{workspaceToolchain:toolchain}:{capturedToolchain:toolchain}),sourceCurrent:true,selectedHostRulesCurrent:true,wholeHostFileChanged:hash(hostSource.path)!==hostSource.sha256,selectedHostRules,boundToolchainInputs:[...boundInputs.values()],
    scope:{algorithm:'actual bounded production verify template, only read-only SetupAPI/CM Reader leaves controlled',deviceApisExecuted:false,
      productionReader:'actual SetupAPI/CM imports retained by default and PS exported compile-only functions, never called by fixture',
      maximumNodeReads:1024,maximumEnumerationCalls:1025,maximumHardwareIdBytesPerNode:16384,maximumKnownExactIds:1024,noParentOrDeviceWrites:true,
      noPhysicalHardwareOrInstalledAppdata:true,checkedConfiguration:'/Od /RTC1 /MT; not an arithmetic-overflow sanitizer',
      productOrHostExecuted:false,deviceServiceDriverOrSteamOperations:false,
      runtimeIntegrated:false,physicalHardwareAccepted:false,wholeGoalComplete:false}};
  save(path.join(out,'RESULT.json'),result);console.log(JSON.stringify({pass:true,variants:results.length,positive:2,semanticFaults:variants.length-2,out}));
}catch(error){save(path.join(out,'FAILURE.json'),{pass:false,message:error.message,stack:error.stack,completedVariants:results,wholeGoalComplete:false});throw error;}


}
