// Real main-source classifier + original source/neutral/final-pipe consumers.
// All OS, device and pipe boundaries remain the existing inert fixture boundaries.
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {createHash} from 'node:crypto';import {trackChild} from './fixtures/monitor_native_publication.mjs';
import {claimedPeerBuildEnv} from './fixtures/virtual_target_return_cold_execution/build-session-claim-peer.mjs';
import {controllerInputTestDefinition} from './ymcc_sim/global/controller-catalog/inputs.mjs';
import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const sourceGroup=path.dirname(repo), mainline=path.dirname(sourceGroup);
const workspace=path.basename(sourceGroup).toLowerCase()==='yemancc-source'&&path.basename(mainline).toLowerCase()==='mainline'
  ? path.dirname(mainline) : repo;
const args=process.argv.slice(2);
const faultsOnly=args.length===1&&args[0]==='--faults-only';
if(!faultsOnly&&args.length&&(args.length!==2||args[0]!=='--out'||!args[1]))throw Error('Usage: [--out fresh workspace evidence directory | --faults-only]');

function checkOutput(raw){
 const root=path.parse(raw).root;
 const parts=raw.slice(root.length).split(/[\\/]/);
 if((root&&(!path.isAbsolute(raw)||! /^[A-Za-z]:[/\\]$/.test(root)))||
    parts.some(p=>!p||/[ .]$/.test(p)||/[<>:"|?*%&^!\x00-\x1f]/.test(p)||
      /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$)(\.|$)/i.test(p))){
  throw Error('CONTROLLER_INPUT_UNSUPPORTED_OUTPUT_PATH');
 }
 const target=path.resolve(raw), relative=path.relative(workspace,target);
 if(!relative||relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative)){
  throw Error('CONTROLLER_INPUT_OUTPUT_OUTSIDE_WORKSPACE');
 }
 for(let parent=target;;parent=path.dirname(parent)){
  const st=fs.lstatSync(parent,{throwIfNoEntry:false});
  if(st&&(!st.isDirectory()||st.isSymbolicLink()||path.relative(fs.realpathSync.native(parent),parent)!=='')){
   throw Error('CONTROLLER_INPUT_OUTPUT_REPARSE_OR_NON_DIRECTORY');
  }
  if(path.dirname(parent)===parent)break;
 }
 return target;
}

const keepEvidence=!faultsOnly&&args.length!==0;
const requested=keepEvidence?checkOutput(args[1]):null;
if(requested){
 const relative=path.relative(repo,requested);
 if(!relative||(!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative))||fs.existsSync(requested)){
  throw Error('CONTROLLER_INPUT_FRESH_EXTERNAL_OUTPUT_REQUIRED');
 }
}
import {withCalibrationRun} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import {withFreshFixtureOutput,withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
import {pinInputFrameBuild,releaseLinkedBatch} from './fixtures/baseline_build_storage.mjs';
const child=trackChild();
let retiredBuildBytes=0;
const allocate=run=>requested
 ? withFreshFixtureOutput(requested,(_dir,_env,_measure,writer)=>
     withHwinfoFixtureOutput(null,'native-scratch',dir=>run(path.resolve(dir),writer),{logCleanup:()=>{},retainScratch:child.pending}),
   {boundedOutput:true})
 : withCalibrationRun(workspace,true,(scratch,_retire,writer)=>run(scratch,writer),()=>!child.pending());
await allocate(async (scratch,writer)=>{
const parent=path.dirname(scratch);
const original=fs.lstatSync(scratch,{bigint:true});
function requireOwnedScratch(){
 if(path.dirname(scratch)!==parent||checkOutput(scratch)!==scratch)throw Error('CONTROLLER_INPUT_SCRATCH_SCOPE_CHANGED');
 const current=fs.lstatSync(scratch,{bigint:true});
 if(current.dev!==original.dev||current.ino!==original.ino)throw Error('CONTROLLER_INPUT_SCRATCH_REPLACED');
}
const removeTree=target=>fs.rmSync(target,{recursive:true,maxRetries:5,retryDelay:100});
const temporary=path.join(scratch,'tmp');
fs.mkdirSync(temporary);
const out=requested??path.join(scratch,'out');
if(!requested)fs.mkdirSync(out);
const localOutput=keepEvidence?null:fs.lstatSync(out,{bigint:true});
let reclaimedPhases=0;
function reclaimLocalPhase(target){
 if(keepEvidence)return;
 requireOwnedScratch();
 if(checkOutput(target)!==target)throw Error('CONTROLLER_INPUT_PHASE_OUTPUT_CHANGED');
 const relative=path.relative(out,target);
 if(!relative||relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw Error('CONTROLLER_INPUT_PHASE_OUTPUT_OUTSIDE_RUN');
 const current=fs.lstatSync(out,{bigint:true});
 if(current.dev!==localOutput.dev||current.ino!==localOutput.ino)throw Error('CONTROLLER_INPUT_PHASE_OUTPUT_REPLACED');
 removeTree(target);
 reclaimedPhases++;
}
const reviewed=JSON.parse(fs.readFileSync(path.join(repo,'tools/ymcc_sim/global/capability-catalog/toolchain-inputs.json'),'utf8'));
const sdkRoot=checkOutput(path.join(workspace,'Environment/Toolchains/dotnet-sdk',reviewed.sdkVersion));
const overrides={DOTNET_ROOT:sdkRoot,DOTNET_ROOT_X64:sdkRoot,DOTNET_MULTILEVEL_LOOKUP:'0',
 DOTNET_NOLOGO:'1',DOTNET_SKIP_FIRST_TIME_EXPERIENCE:'1',DOTNET_GENERATE_ASPNET_CERTIFICATE:'false',
 TEMP:temporary,TMP:temporary,TMPDIR:temporary,NODE_DISABLE_COMPILE_CACHE:'1',
 DOTNET_CLI_HOME:temporary,DOTNET_CLI_TELEMETRY_OPTOUT:'1',DOTNET_CLI_USE_MSBUILD_SERVER:'0',MSBUILDDISABLENODEREUSE:'1',UseSharedCompilation:'false',
 NUGET_PACKAGES:path.join(temporary,'pkg'),NUGET_HTTP_CACHE_PATH:path.join(temporary,'http'),
 NUGET_PLUGINS_CACHE_PATH:path.join(temporary,'plugins'),NUGET_SCRATCH:path.join(temporary,'nuget')};
const childEnv=claimedPeerBuildEnv(temporary,sdkRoot);
const reserved=new Set([...Object.keys(overrides),'MSBuildExtensionsPath','DOTNET_STARTUP_HOOKS'].map(k=>k.toUpperCase()));
for(const key of Object.keys(childEnv))if(reserved.has(key.toUpperCase()))delete childEnv[key];
Object.assign(childEnv,overrides);
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
for(const reference of reviewed.roslynReferences){
 const file=path.join(sdkRoot,'sdk',reviewed.sdkVersion,'Roslyn/bincore',reference.file);
 if(path.relative(file,fs.realpathSync.native(file))||sha(file)!==reference.sha256)throw Error('CONTROLLER_ROSLYN_IDENTITY_MISMATCH');
}
const originalRoot=process.env.DOTNET_ROOT;
let inputs;
try{process.env.DOTNET_ROOT=sdkRoot;inputs=controllerInputTestDefinition(repo);}
finally{if(originalRoot===undefined)delete process.env.DOTNET_ROOT;else process.env.DOTNET_ROOT=originalRoot;}
const sources=[...new Set([...inputs.sources.map(f=>path.join(repo,f)),...inputs.artifacts])];
// Pin the full frame projection, including the prepared envelope and restoration cases.
// Count the original non-Sony matrix independently of the Sony-only extension.
const sonyFrame=Object.freeze({cases:67,assertions:681});
const expectedFrame=Object.freeze({cases:369+sonyFrame.cases,assertions:6032+sonyFrame.assertions});
const before=sources.map(file=>({path:file,sha256:sha(file)})),positives=[],faults=[];let failure=null;
const mainInput=before.find(row=>row.path===path.join(repo,'native/main.cpp'));
if(!mainInput)throw Error('CONTROLLER_INPUT_MAIN_PIN_MISSING');
const checkMain=phase=>{if(sha(mainInput.path)!==mainInput.sha256)throw Error('CONTROLLER_INPUT_MAIN_CHANGED:'+phase);};
const call=(exe,argv,dir,log,timeout=120000)=>{const result=child.run(exe,argv,{cwd:dir,env:childEnv,
 stdio:writer!==undefined&&exe===process.execPath&&['frame','pipe','power','msi-read'].includes(path.basename(argv[2]??''))&&argv[1]==='--out'?[writer,'pipe','pipe']:'pipe',windowsHide:true,encoding:'utf8',timeout,maxBuffer:8*1024*1024});const text=(result.stdout??'')+(result.stderr??'')+(result.error?.stack??'');fs.writeFileSync(path.join(dir,log),text);if(!keepEvidence&&result.status!==0&&!(log==='execute.log'&&result.status===1))console.error(log+': '+text.slice(-4000));return result;};
const load=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
try {
 let baseline;
 if(faultsOnly){
  const target=path.join(out,'frame');
  const generated=call(process.execPath,[path.join(repo,'tools/input_frame_submission_selftest.mjs'),'--out',target,'--prepare-only'],out,'prepare.log');
  if(generated.status!==0)throw Error('CONTROLLER_FRAME_PREPARATION_FAILED');
  const runs=fs.readdirSync(target,{withFileTypes:true}).filter(e=>e.isDirectory());
  if(runs.length!==1)throw Error('CONTROLLER_FRAME_RUN_COUNT');
  baseline=path.join(target,runs[0].name);
  const prepared=load(path.join(baseline,'PREPARED.json'));
  const captured=new Map(before.map(item=>[item.path,item.sha256]));
  for(const row of prepared.resolvedInputs){
   if(captured.get(row.path)!==row.sha256)throw Error('CONTROLLER_PREPARED_INPUT_CHANGED:'+row.name);
  }
  if(prepared.actualCompiles!==0||prepared.actualExecutions!==0||sha(path.join(baseline,'fixture.cpp'))!==prepared.generatedFixture.sha256)
   throw Error('CONTROLLER_FRAME_PREPARATION_CHANGED');
  checkMain('prepare');
 }else{
 const generated=call(process.execPath,[path.join(repo,'tools/hc_capability_catalog_generate.mjs'),'--check','--out',path.join(out,'catalog-check')],out,'catalog-check.log');checkMain('catalog-check');if(generated.status!==0)throw Error('CONTROLLER_TOTAL_CATALOG_NOT_CURRENT');reclaimLocalPhase(path.join(out,'catalog-check'));
 for(const [id,script]of [['frame','input_frame_submission_selftest.mjs'],['pipe','input_frame_pipe_issue_selftest.mjs'],['power','input_power_gate_r122_selftest.mjs'],['msi-read','msi_canonical_submission_r123_selftest.mjs']]) {
  const target=path.join(out,id),execution=call(process.execPath,[path.join(repo,'tools',script),'--out',target,...(id==='pipe'?['--case-group','original',...(keepEvidence?[]:['--memory-runtime'])]:[])],out,id+'.log');
  checkMain(id);if(execution.status!==0){console.error(String(execution.stderr||execution.stdout||execution.error).slice(-1400));throw Error('CONTROLLER_ACTUAL_CONSUMER_FAILED:'+id);}
  const report=load(path.join(target,'LATEST.json'));
  const configs=report.results??report.profiles,expected=id==='pipe'?['Release','Checked']:['Release-diagnostic-off','Release-diagnostic-on','Checked-diagnostic-off','Checked-diagnostic-on'];
  if(!configs||(id!=='pipe'&&report.passed!==true)||report.sourceChangedDuringRun?.length||report.sourceChanged?.length||Object.keys(configs).length!==expected.length||expected.some(name=>!configs[name]?.passed||!configs[name].assertions)||(id==='frame'&&Object.values(configs).some(r=>r.cases!==expectedFrame.cases||r.assertions!==expectedFrame.assertions||r.sony?.cases!==sonyFrame.cases||r.sony?.assertions!==sonyFrame.assertions)))throw Error('CONTROLLER_ORIGINAL_CONFIGURATIONS_NOT_PROVEN:'+id);
  if(id==='frame'&&!keepEvidence){
   // Fault variants still need the frozen source tree, but not the four linked builds.
   requireOwnedScratch();
   const frameRoot=checkOutput(report.run);
   if(path.dirname(frameRoot)!==target||frameRoot!==report.run)throw Error('CONTROLLER_FRAME_RUN_OUTSIDE_TARGET');
   const builds=expected.map(name=>{
    const dir=path.join(frameRoot,name),exe=configs[name].exe;
    if(!exe||path.relative(path.join(dir,'fixture.exe'),exe.path)!=='')throw Error('CONTROLLER_FRAME_EXE_PATH:'+name);
    const build=pinInputFrameBuild(dir);
    if(build.executableSha256!==exe.sha256)throw Error('CONTROLLER_FRAME_EXE_CHANGED:'+name);
    return build;
   });
   releaseLinkedBatch(builds);
   for(const build of builds){
    const retired=build.retire(false);
    retiredBuildBytes+=retired.removedObject.bytes+retired.executable.bytes;
   }
   console.log('frame: retired linked bytes before remaining consumers: '+retiredBuildBytes);
  }
  positives.push({id,status:'PASS',run:report.run,reportSha256:sha(path.join(report.run,'RESULT.json')),configurations:Object.entries(configs).map(([name,r])=>({name,cases:r.cases??r.tests,assertions:r.assertions}))});
  if(id!=='frame')reclaimLocalPhase(target);
  console.log(id+': PASS in '+expected.length+' configurations');
 }
 baseline=positives[0].run;
 }
 const originalCpp=fs.readFileSync(path.join(baseline,'fixture.cpp'),'utf8'),oldInclude='#include '+JSON.stringify(path.join(baseline,'controller-input/HcControllerInputCapabilityCatalog.h').replaceAll('\\','/'));
 if(originalCpp.split(oldInclude).length!==2)throw Error('CONTROLLER_FIXTURE_PREAMBLE_NOT_UNIQUE');
 const header=fs.readFileSync(path.join(baseline,'controller-input/HcControllerInputCapabilityCatalog.generated.h'),'utf8');
 const spec=[
  ['missing-registration','"controller.input.xinput.standard"','""'],
  ['xinput-mask-bypassed','}, true, true}', '}, false, true}'],
  ['msi-discriminator-lost','InputKind::MsiDInput, {"msi-dinput", ""}','InputKind::XInput, {"msi-dinput", ""}'],
  ['unknown-source-admitted','{"msi-dinput", ""}','{"msi-dinput", "unknown"}'],
  ['msi-mask-required','{"msi-dinput", ""}, false, true}', '{"msi-dinput", ""}, true, true}'],
 ];
 for(const [index,[id,marker,replacement]]of spec.entries()){
  const dir=path.join(out,'faults',String(index));fs.mkdirSync(dir,{recursive:true});const changed=header.replace(marker,()=>replacement);if(changed===header)throw Error('CONTROLLER_FAULT_MARKER_MISSING:'+id);
  fs.copyFileSync(path.join(baseline,'controller-input/HcControllerInputCapabilityCatalog.h'),path.join(dir,'HcControllerInputCapabilityCatalog.h'));
  fs.writeFileSync(path.join(dir,'HcControllerInputCapabilityCatalog.generated.h'),changed);
  const alteredInclude='#include '+JSON.stringify(path.join(dir,'HcControllerInputCapabilityCatalog.h').replaceAll('\\','/'));
  fs.writeFileSync(path.join(dir,'fixture.cpp'),originalCpp.replace(oldInclude,()=>alteredInclude));
  const configurations=[];for(const name of ['Release','Checked']){
   const build=path.join(dir,name);fs.mkdirSync(build);const exe=path.join(build,'fixture.exe'),batch=path.join(build,'build.cmd'),vc=process.env.YMCC_VCVARS64??'C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';const q=s=>'"'+s+'"';
   fs.writeFileSync(batch,calibrationToolchainPreamble(vc)+'set VSLANG=1033\r\ncl /nologo /std:c++20 /utf-8 /EHsc /W4 /WX /permissive- /sdl '+(name==='Release'?'/O2 /MT /DNDEBUG':'/Od /MTd /RTC1 /D_DEBUG')+' /I'+q(path.join(baseline,'source'))+' '+q(path.join(dir,'fixture.cpp'))+' /Fo'+q(path.join(build,'fixture.obj'))+' /Fe'+q(exe)+' /link advapi32.lib\r\nexit /b %errorlevel%\r\n');
   const compiled=call('cmd.exe',['/d','/c',batch],build,'compile.log',60000);if(compiled.status!==0)throw Error('CONTROLLER_FAULT_COMPILE_NOT_DETECTION:'+id);
   const linked=keepEvidence?null:pinInputFrameBuild(build);
   linked?.releaseObject();
   const executed=call(exe,[],build,'execute.log',30000);let observed;try{observed=JSON.parse(executed.stdout);}catch{throw Error('CONTROLLER_FAULT_NO_SEMANTIC_REPORT:'+id);}
   const detected=executed.status===1&&observed.failures?.some(f=>f.case.startsWith('unified/'))&&observed.cases?.length===expectedFrame.cases;
   checkMain('fault:'+id+':'+name);configurations.push({name,detected,exitCode:executed.status,failedAssertions:observed.failures?.length,caseCount:observed.cases?.length,executableSha256:sha(exe)});
   if(linked){
    if(linked.executableSha256!==configurations.at(-1).executableSha256)throw Error('CONTROLLER_FAULT_EXE_CHANGED:'+id);
    const retired=linked.retire(false);
    retiredBuildBytes+=retired.removedObject.bytes+retired.executable.bytes;
   }
  }
  const detected=configurations.every(c=>c.detected);faults.push({id,status:detected?'PASS':'FAIL',actualSemanticDetection:detected,configurations});console.log(id+': '+(detected?'DETECTED':'FAIL'));if(!detected)throw Error('CONTROLLER_BINDING_FAULT_NOT_DETECTED:'+id);reclaimLocalPhase(dir);
 }
}catch(error){if(child.pending())throw error;failure=error.message;}
const changes=before.filter(row=>sha(row.path)!==row.sha256),status=!failure&&!changes.length&&positives.length===(faultsOnly?0:4)&&faults.length===5?(faultsOnly?'FAULTS_ONLY_DETECTED':'PASS'):'FAIL';
function tree(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?tree(path.join(dir,entry.name)):[path.join(dir,entry.name)]);}
const result={schemaVersion:1,status,positives,faults,failure,sourceInputs:before,sourceChanges:changes,outputEvidence:keepEvidence?tree(out).map(file=>({file,sha256:sha(file)})):[],claims:{actualClassifierAndOriginalConsumers:status==='PASS',deviceIo:false,realHostOrDriver:false,sourceHidingChanged:false,wholeControllerDomainComplete:false,performanceReductionMeasured:false}};
fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({status,positiveConsumers:positives.length,compiledBindingFaults:faults.length,retiredBuildBytes,reclaimedPhases,failure,sourceChanges:changes.length,changedPaths:changes.map(row=>row.path)}));if(status==='FAIL')process.exitCode=1;
});
