import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {makeFreshCalibrationFixtureOutput, reclaimCalibrationFixtureScratch} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import {managedFixtureEnvironment} from './ymcc_sim/global/controller-signal-evidence/environment.mjs';

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const args=process.argv.slice(2);
const values=new Map();
for(let index=0;index<args.length;++index){const name=args[index];assert(['--output','--baseline','--source','--case'].includes(name)&&!values.has(name),'Unknown or duplicate helper option: '+name);const value=args[++index];assert(typeof value==='string'&&value.trim()&&!value.startsWith('--'),'Missing helper option value: '+name);values.set(name,value);}
const option=(name,fallback)=>values.has(name)?values.get(name):fallback;
const selectedCase=option('--case',null);assert(selectedCase===null||selectedCase==='timing'||selectedCase==='gpd-root-cycle'||selectedCase==='gpd-cold-lifetime','Unknown helper case');assert(!(selectedCase==='timing'&&values.has('--baseline')),'Timing selection cannot execute baseline');
const workspace=path.resolve(repo,'../../..');
assert.equal(path.parse(workspace).root.toLowerCase(),'g:\\','Expected G: workspace');
const explicit=values.has('--output');
const cold=selectedCase==='gpd-cold-lifetime';
const coldDotnet=process.env.YMCC_COLD_DOTNET;
if(cold)assert(explicit&&coldDotnet&&path.isAbsolute(coldDotnet),'Cold lifetime requires explicit output and absolute dotnet');
const dotnet=path.resolve(cold?coldDotnet:path.join(workspace,'Environment/Toolchains/dotnet-sdk/10.0.400/dotnet.exe'));
const relativeDotnet=path.relative(workspace,dotnet);
assert(relativeDotnet&&!path.isAbsolute(relativeDotnet)&&relativeDotnet!=='..'&&!relativeDotnet.startsWith('..'+path.sep)&&
 fs.lstatSync(dotnet).isFile()&&path.relative(dotnet,fs.realpathSync.native(dotnet))==='', 'Expected a regular workspace dotnet executable');
const output=explicit?path.resolve(values.get('--output')):path.join(workspace,'Temp','lc-'+crypto.randomBytes(6).toString('hex'));
const inertImportNames=new Set(['WaitForCycleCancellation','Locate','Property','Parent','DeviceId','DevNodeStatus','Disable','Enable',
 'InterfaceSize','Interfaces','InterfaceProperty','OpenHid','OpenDevice','CycleUsbHubPort','HidAttributesRead','HidPreparsedRead','HidCapabilitiesRead','HidPreparsedFree']);
makeFreshCalibrationFixtureOutput(workspace,output);
try {
 const env=managedFixtureEnvironment({ambient:process.env,dotnetRoot:path.dirname(dotnet),out:output});
 const scratch=path.join(output,'.managed');
 const config=path.join(scratch,'NuGet.Config');
 Object.assign(env,{TMPDIR:env.TEMP,NUGET_HTTP_CACHE_PATH:path.join(scratch,'http'),
  NUGET_PLUGINS_CACHE_PATH:path.join(scratch,'plugins'),NUGET_SCRATCH:path.join(scratch,'nuget')});
 for(const key of ['USERPROFILE','DOTNET_CLI_HOME','APPDATA','LOCALAPPDATA','TEMP','NUGET_PACKAGES','MSBuildUserExtensionsPath',
   'NUGET_HTTP_CACHE_PATH','NUGET_PLUGINS_CACHE_PATH','NUGET_SCRATCH'])fs.mkdirSync(env[key],{recursive:true});
 fs.writeFileSync(config,'<configuration><packageSources><clear /></packageSources><fallbackPackageFolders><clear /></fallbackPackageFolders></configuration>\n',{flag:'wx'});
 const invoke=(args,options)=>{
  const parameters=args[0]==='build'?[...args,'-p:RestoreConfigFile='+config,
  '-p:ImportDirectoryBuildProps=false','-p:ImportDirectoryBuildTargets=false','-p:ImportDirectoryPackagesProps=false']:args;
  const result=spawnSync(dotnet,parameters,
   {...options,env:cold?{...env,YMCC_COLD_FIXTURE_PARENT_PID:String(process.pid)}:env,windowsHide:true});
  return Object.assign(result,{fixtureArguments:parameters});
 };
 if(cold){
  const {runGpdColdLifetime}=await import('./gpd-cold-lifetime.mjs');
  runGpdColdLifetime({repo,values,out:output,dotnet,invoke,prepareSource,renderFixture,runnerPath:fileURLToPath(import.meta.url)});
 }else runCaps(invoke);
} finally {
 if(!explicit)console.log('FIXTURE_SCRATCH_RECLAIMED '+JSON.stringify(reclaimCalibrationFixtureScratch(workspace,output)));
}

function prepareSource(raw,{baseline=false}={}){
 let source=raw.replace('internal static class MsiNativePortCycle','internal static partial class MsiNativePortCycle')
  .replace('using Microsoft.Win32;','using Registry = InertRegistry.Registry;');
 const imports=[...source.matchAll(/^    \[DllImport\([^\r\n]*?\)\][ \t]*(?:\r?\n[ \t]*)?(?:\[return:[^\r\n]*?\][ \t]*(?:\r?\n[ \t]*)?)?private static extern \w+ (\w+)\([^;]*?\);/gm)];
 const names=new Set(imports.map(match=>match[1]));
 assert(names.size===imports.length&&[...names].every(name=>inertImportNames.has(name)), 'Unknown or repeated helper import');
 if(!baseline)assert.equal(names.size,15+Number(names.has('WaitForCycleCancellation'))+Number(names.has('CycleUsbHubPort')));
 for(const declaration of imports)source=source.replace(declaration[0],'');
 assert(!/\b(?:DllImport|LibraryImport|extern)\b/.test(source),'Unreplaced external helper entry');
 return {source,imports:names.size,direct:names.has('CycleUsbHubPort'),cancellation:names.has('WaitForCycleCancellation')};
}
function renderFixture(pathname,direct){return (direct?'#define YMCC_DIRECT_GPD\n':'')+fs.readFileSync(pathname,'utf8');}

function runCaps(invoke){
const baseline=option('--baseline',null);
const sourcePath=path.resolve(option('--source',path.join(repo,'InputHost/MsiNativePortCycle.cs')));
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const original=fs.readFileSync(sourcePath);
const prepared=prepareSource(original.toString('utf8'));
const cancellationWaitInert=prepared.cancellation;
const fixturePath=path.join(repo,'tools/fixtures/native_game_hid_caps/Fixture.cs');
const summaries=[];
const fixtureSha256=hash(fs.readFileSync(fixturePath));
const runnerSha256=hash(fs.readFileSync(fileURLToPath(import.meta.url)));
const executions=[];
const recordedSpawn=(parameters,options)=>{
 const started=Date.now(),value=invoke(parameters,options);
 executions.push({program:dotnet,parameters:value.fixtureArguments,startedAt:new Date(started).toISOString(),elapsedMs:Date.now()-started,
  effectiveTimeoutMs:options.timeout,exitCode:value.status,signal:value.signal,spawnError:value.error?{code:value.error.code,message:value.error.message}:null,
  timedOut:value.error?.code==='ETIMEDOUT'});
 return value;
};
const identity={startedAt:new Date().toISOString(),sourcePath,sourceSha256:hash(original),fixtureSha256,runnerSha256,executions};
fs.writeFileSync(path.join(output,'SOURCE.cs'),original);
fs.writeFileSync(path.join(output,'RESULT.json'),JSON.stringify({...identity,passed:false,status:'started',configurations:[]},null,2)+'\n');
try {
for(const configuration of (selectedCase==='gpd-root-cycle'?['Release']:['Release','Checked'])){
 const directory=path.join(output,configuration);fs.mkdirSync(directory,{recursive:true});
 fs.writeFileSync(path.join(directory,'Actual.cs'),prepared.source);
 fs.writeFileSync(path.join(directory,'Fixture.cs'),renderFixture(fixturePath,prepared.direct));
 const project=path.join(directory,'Fixture.csproj');
 fs.writeFileSync(project,`<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable><TreatWarningsAsErrors>true</TreatWarningsAsErrors><CheckForOverflowUnderflow>${configuration==='Checked'}</CheckForOverflowUnderflow><NuGetAudit>false</NuGetAudit><UseSharedCompilation>false</UseSharedCompilation></PropertyGroup></Project>`);
 for(const [label,command] of [['build',['build',project,'--configuration','Release','--nologo','--verbosity','quiet']],['run',[path.join(directory,'bin/Release/net10.0/Fixture.dll'),path.join(directory,'RESULT.json'),...(selectedCase?['--case',selectedCase]:[])]]]){
  const result=recordedSpawn(command,{cwd:directory,encoding:'utf8',timeout:120000});fs.writeFileSync(path.join(directory,label+'.log'),(result.stdout??'')+(result.stderr??''));assert.equal(result.status,0,configuration+' '+label+' '+result.stdout+' '+result.stderr);
 }
 const result=JSON.parse(fs.readFileSync(path.join(directory,'RESULT.json'),'utf8'));assert(result.passed);summaries.push({configuration,...result,results:undefined});console.log(configuration+': '+result.cases+' cases / '+result.assertions+' assertions PASS');
}
if(baseline){
 const directory=path.join(output,'baseline');fs.mkdirSync(directory,{recursive:true});
 const frozen=prepareSource(fs.readFileSync(baseline,'utf8'),{baseline:true});
 let source=frozen.source;
 if(selectedCase!=='gpd-root-cycle'){
 const definition=original.toString('utf8').replace(/\r\n/g,'\n');
 const structs=definition.slice(definition.indexOf('    [StructLayout(LayoutKind.Sequential)]\n    private struct HidAttributes'),definition.indexOf('    private static bool HidInterfaceMatches'));
 assert(structs.includes('private struct HidCaps'));
 source+='\ninternal static partial class MsiNativePortCycle {\n'+structs+'\n}\n';
 }
 fs.writeFileSync(path.join(directory,'Actual.cs'),source);fs.writeFileSync(path.join(directory,'Fixture.cs'),renderFixture(fixturePath,frozen.direct));fs.copyFileSync(path.join(output,'Release/Fixture.csproj'),path.join(directory,'Fixture.csproj'));
 for(const [label,command] of [['build',['build',path.join(directory,'Fixture.csproj'),'--configuration','Release','--nologo','--verbosity','quiet']],['run',[path.join(directory,'bin/Release/net10.0/Fixture.dll'),path.join(directory,'RESULT.json'),...(selectedCase==='gpd-root-cycle'?['--case',selectedCase]:['--baseline'])]]]){
  const result=recordedSpawn(command,{cwd:directory,encoding:'utf8',timeout:120000});fs.writeFileSync(path.join(directory,label+'.log'),(result.stdout??'')+(result.stderr??''));assert.equal(result.status,label==='run'&&selectedCase==='gpd-root-cycle'?1:0,'baseline '+label+' '+result.stdout+' '+result.stderr);
 }
 const result=JSON.parse(fs.readFileSync(path.join(directory,'RESULT.json'),'utf8'));if(selectedCase==='gpd-root-cycle'){assert.equal(result.passed,false);assert(result.failures.some(row=>row.includes('no CM Disable/Enable')));summaries.push({configuration:'original-gpd-root-veto-counterexample',...result,results:undefined,expectedFailure:true});}else{assert.equal(result.results[0].result,8);summaries.push({configuration:'original-empty-compatible-counterexample',...result,results:undefined});}
}
const mutations=[
 {name:'bypass-rog-hid-mutation-quarantine',before:'if(!GameNodeRefreshMutationAllowed(root,target))',after:'if(false && !GameNodeRefreshMutationAllowed(root,target))',required:'quarantined ROG HID node has no device operations',expected:''},
 {name:'wash-failed-execution-success',before:'return enabled;',after:'return true;',required:'result=0 expected=6',expected:''},
 {name:'skip-owned-enable-compensation',before:'if(!enabled && compensationCurrent is not null)',after:'if(false && !enabled && compensationCurrent is not null)',required:'bounded exact enable compensation',expected:''},
 {name:'skip-return-identity-revalidation',before:'var currentReturn=compensationCurrent();',after:'var currentReturn=true;',required:'no retry on changed or unknown identity',expected:''},
 {name:'suppress-refresh-failure-facts',before:'refreshFacts?.WriteFailure(error);return 6;',after:'_ = error;return 6;',required:'refresh diagnostic present',expected:''},
 {name:'original-usb-only-xusb',before:'(root.StartsWith(@"USB\\VID_0B05&",StringComparison.OrdinalIgnoreCase) && instance.StartsWith(@"HID\\",StringComparison.OrdinalIgnoreCase))',after:'false',required:'field-hid-xusb',expected:'result=2 expected=0'},
 {name:'freeze-disable-duration',before:'facts.DisableCallElapsedMs=GameRefreshFacts.MonotonicElapsedMs(disableStarted);',after:'facts.DisableCallElapsedMs=17;',required:'disable excludes observation exact monotonic ms or null',expected:''},
 {name:'trust-without-live-caps',before:'currentUsage is not null?currentUsage()',after:'currentUsage is not null?true',required:'non-game'},
 {name:'skip-pre-mutation-authority',before:'if(currentAuthority is not null && !currentAuthority())throw new HidAuthorityChangedException();',after:'if(currentAuthority is not null && ((Func<bool>)(()=>false))())throw new HidAuthorityChangedException();',required:'immediate-before-disable'},
];
for(const mutation of (selectedCase==='gpd-root-cycle'?[]:selectedCase?mutations.filter(row=>row.name==='freeze-disable-duration'):mutations)){
 const directory=path.join(output,mutation.name);fs.mkdirSync(directory,{recursive:true});
 const actual=fs.readFileSync(path.join(output,'Release/Actual.cs'),'utf8');assert.equal(actual.split(mutation.before).length,2);
 fs.writeFileSync(path.join(directory,'Actual.cs'),actual.replace(mutation.before,mutation.after));fs.writeFileSync(path.join(directory,'Fixture.cs'),renderFixture(fixturePath,prepared.direct));fs.copyFileSync(path.join(output,'Release/Fixture.csproj'),path.join(directory,'Fixture.csproj'));
 const build=recordedSpawn(['build',path.join(directory,'Fixture.csproj'),'--configuration','Release','--nologo','--verbosity','quiet'],{cwd:directory,encoding:'utf8',timeout:120000});fs.writeFileSync(path.join(directory,'build.log'),(build.stdout??'')+(build.stderr??''));assert.equal(build.status,0,mutation.name+' build '+build.stdout+build.stderr);
 const run=recordedSpawn([path.join(directory,'bin/Release/net10.0/Fixture.dll'),path.join(directory,'RESULT.json'),...(selectedCase?['--case',selectedCase]:[])],{cwd:directory,encoding:'utf8',timeout:60000});fs.writeFileSync(path.join(directory,'run.log'),(run.stdout??'')+(run.stderr??''));assert.equal(run.status,1,mutation.name+' must be caught');
 const result=JSON.parse(fs.readFileSync(path.join(directory,'RESULT.json'),'utf8'));assert(result.failures.some(failure=>failure.includes(mutation.required)&&failure.includes(mutation.expected??'result=0 expected=8')));summaries.push({configuration:mutation.name,expectedFailure:true,detectedFailures:result.failures.length,cases:result.cases,assertions:result.assertions});console.log(mutation.name+': detected '+result.failures.length+' failures');
}
assert.equal(hash(fs.readFileSync(sourcePath)),hash(original));
assert.equal(hash(fs.readFileSync(fixturePath)),fixtureSha256);
assert.equal(hash(fs.readFileSync(fileURLToPath(import.meta.url))),runnerSha256);
fs.writeFileSync(path.join(output,'RESULT.json'),JSON.stringify({...identity,passed:true,status:'passed',selection:selectedCase??'default',configurations:summaries,realHardwareAccess:false,realSdkLoaded:false,productMainExecuted:false,fullActualHelperCompiled:true,replacements:['CM/HID/file imports replaced by inert bodies','registry and parent lifetime inert','Nefarius classes inert','Stopwatch forwards real monotonic time except explicit inert timing cases','partial keyword only','optional cancellation wait fails closed without OS access'],importCount:prepared.imports,cancellationWaitInert,usbHubIoctlInert:prepared.direct},null,2)+'\n');
}catch(error){
 if(explicit)fs.writeFileSync(path.join(output,'RESULT.json'),JSON.stringify({...identity,passed:false,status:'failed',error:String(error.message).slice(0,2000),configurations:summaries},null,2)+'\n');
 throw error;
}
}
