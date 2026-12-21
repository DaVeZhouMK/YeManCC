import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {withFreshFixtureOutput,withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
import {repo,bootFixtureOutputFile} from './boot_modes_fixture/harness.mjs';

const args=process.argv.slice(2);
if(args.length && (args.length!==2||args[0]!=='--out'||!path.isAbsolute(args[1])))
 throw Error('Use --out ABS_FRESH_PRIVATE_DIR or omit for temporary execution');
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const product=path.join(repo,'InputHost/XboxSdkDiagnostics.cs');
const fixture=path.join(repo,'tools/fixtures/input_sdk_diagnostics/fixture.cs');
const sdk=path.resolve(repo,'../../../Environment/Toolchains/dotnet-sdk/10.0.400');

function execute(destination){
 return withHwinfoFixtureOutput(null,'native-scratch',(out,env)=>{
  const identities=[product,fixture].map(p=>({path:p,sha256:hash(p)}));
  let source=fs.readFileSync(product,'utf8');
  const replace=(a,b)=>{if(source.split(a).length!==2)throw Error('actual source leaf anchor');source=source.replace(a,b);};
  replace('Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "YeManCC")','TestPaths.LogRoot');replace('Path.Combine(Path.GetTempPath(), "HIDMaestro")','TestPaths.SdkRoot');const marker='    private static object DeviceSnapshot(string id)';const start=source.indexOf(marker),open=source.indexOf('{',start);let end=open,depth=0;for(;end<source.length;++end){if(source[end]==='{')++depth;else if(source[end]==='}'&&!--depth){++end;break;}}if(start<0||end<=open)throw Error('snapshot leaf extent');source=source.slice(0,start)+'    private static object DeviceSnapshot(string id) { ++TestPaths.ProbeCalls; if(TestPaths.ThrowProbe)throw new IOException("fixture-read-error");return new { instanceId=id,problem=28,started=false,fixtureLeaf=true }; }'+source.slice(end);
  const generated=path.join(out,'SdkDiagnostics.cs');
  fs.writeFileSync(generated,source,{flag:'wx'});
  fs.copyFileSync(fixture,path.join(out,'Fixture.cs'),fs.constants.COPYFILE_EXCL);
  fs.writeFileSync(path.join(out,'Fixture.csproj'),'<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0-windows</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable><EnableDefaultCompileItems>true</EnableDefaultCompileItems></PropertyGroup></Project>',{flag:'wx'});
  fs.writeFileSync(path.join(out,'NuGet.Config'),'<configuration><packageSources><clear/></packageSources></configuration>',{flag:'wx'});
  const pins={inputs:identities,generatedSha256:hash(generated),normalHostMainExecuted:false,realSdkLoaded:false,realDeviceApiCalled:false};
  const childEnv={...env,DOTNET_ROOT:sdk,DOTNET_CLI_HOME:out,DOTNET_CLI_TELEMETRY_OPTOUT:'1',
   DOTNET_NOLOGO:'1',DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE:'true',DOTNET_SKIP_FIRST_TIME_EXPERIENCE:'1',
   NUGET_PACKAGES:path.join(out,'packages'),NUGET_HTTP_CACHE_PATH:path.join(out,'http'),
   NUGET_PLUGINS_CACHE_PATH:path.join(out,'plugins'),NUGET_SCRATCH:path.join(out,'nuget'),
   APPDATA:out,LOCALAPPDATA:out,USERPROFILE:out,HOME:out,MSBUILDDISABLENODEREUSE:'1'};
  for(const key of Object.keys(childEnv))if(/^(MSBuildSDKsPath|MSBuildExtensionsPath|DOTNET_HOST_PATH|DOTNET_STARTUP_HOOKS)$/i.test(key))delete childEnv[key];
  const build=['build','Fixture.csproj','-c','Release','--nologo','--disable-build-servers',
   '--configfile',path.join(out,'NuGet.Config'),'-p:NuGetAudit=false','-p:UseSharedCompilation=false',
   '-p:ImportDirectoryBuildProps=false','-p:ImportDirectoryBuildTargets=false'];
  const run=[path.join(out,'bin/Release/net10.0-windows/Fixture.dll'),out];
  for(const [stage,cmd] of [['build',build],['run',run]]){
   const r=spawnSync(path.join(sdk,'dotnet.exe'),cmd,{cwd:out,encoding:'utf8',windowsHide:true,
     maxBuffer:2*1024**2,timeout:60000,env:childEnv});
   if(r.error||r.status!==0)throw Error(stage+' failed '+(r.error??r.status)+' '+((r.stdout??'')+(r.stderr??'')).slice(-2048));
  }
  for(const x of identities)assert.equal(hash(x.path),x.sha256,'Source drift');
  assert.equal(hash(generated),pins.generatedSha256);
  const file=bootFixtureOutputFile(out,'RESULT.json');
  assert(fs.statSync(file).size<=1024**2);
  const result=JSON.parse(fs.readFileSync(file,'utf8'));
  assert(result.pass===true&&Number.isSafeInteger(result.checks)&&result.checks>0&&result.failures.length===0);
  for(const key of ['normalHostMainExecuted','realSdkLoaded','realDeviceApiCalled'])assert.equal(result[key],false);
  if(destination){
   for(const [name,value] of [['SOURCE-BINDINGS.json',pins],['RESULT.json',result]])
    fs.writeFileSync(bootFixtureOutputFile(destination,name),JSON.stringify(value,null,2),{flag:'wx'});
  }
  console.log(JSON.stringify(result));
 },{logCleanup:()=>{}});
}
if(args.length)withFreshFixtureOutput(args[1],execute,{boundedOutput:true});
else execute(null);
