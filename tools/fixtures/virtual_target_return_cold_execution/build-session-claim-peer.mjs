import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';

export const claimedPeerSources=[
 'tools/fixtures/virtual_target_return_cold_execution/SessionClaimPeer.cs',
 'InputHost/HostInputPowerBinding.cs',
 'native/SharedSleepPower/RemoteNativePowerClient.cs',
 'native/SharedSleepPower/RemotePowerContracts.cs'
];

export function claimedPeerBuildEnv(dir,dotnetRoot,inherited=process.env){
 const overrides={DOTNET_ROOT:dotnetRoot,DOTNET_MULTILEVEL_LOOKUP:'0',DOTNET_CLI_HOME:dir,
  DOTNET_CLI_TELEMETRY_OPTOUT:'1',DOTNET_NOLOGO:'1',DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE:'true',
  DOTNET_CLI_USE_MSBUILD_SERVER:'0',MSBUILDDISABLENODEREUSE:'1',TEMP:dir,TMP:dir,TMPDIR:dir,
  NUGET_PACKAGES:path.join(dir,'packages'),NUGET_HTTP_CACHE_PATH:path.join(dir,'nuget-http'),
  NUGET_SCRATCH:path.join(dir,'nuget-scratch'),NUGET_PLUGINS_CACHE_PATH:path.join(dir,'nuget-plugins')};
 const blocked=new Set([...Object.keys(overrides),'MSBuildSDKsPath','MSBUILD_EXE_PATH','DOTNET_HOST_PATH',
  'BaseOutputPath','OutputPath','OutDir','BaseIntermediateOutputPath','IntermediateOutputPath',
  'MSBuildProjectExtensionsPath','ArtifactsPath','UseArtifactsOutput','RestorePackagesPath','RestoreOutputPath',
  'PublishDir','PackageOutputPath','CompilerGeneratedFilesOutputPath','MSBuildDebugPath','MSBUILDLOGTASKINPUTS',
  'DOTNET_BUNDLE_EXTRACT_BASE_DIR','NUGET_FALLBACK_PACKAGES'].map(key=>key.toUpperCase()));
 return {...Object.fromEntries(Object.entries(inherited).filter(([key])=>!blocked.has(key.toUpperCase()))),...overrides};
}

export function buildClaimedPeer(out,dotnetRoot,sources,stageTimeout=(cap)=>cap,runSync=spawnSync){
 const dir=path.join(out,'managed-peer'),dotnet=path.join(dotnetRoot,'dotnet.exe');
 const pin=filename=>{const bytes=fs.readFileSync(filename);return {path:filename,bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};};
 const tool=pin(dotnet);
 fs.mkdirSync(dir);
 const write=(name,data)=>{const target=path.join(dir,name);fs.writeFileSync(target,data,{flag:'wx'});return target;};
 const files=claimedPeerSources.map(relative=>{
  const input=sources.find(row=>row.relative===relative);
  const target=write(path.basename(relative),fs.readFileSync(input.snapshot));
  const identity=pin(target);assert.equal(identity.sha256,input.sha256);
  return identity;
 });
 const project=write('Peer.csproj',`<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable><UseAppHost>false</UseAppHost><NuGetAudit>false</NuGetAudit><EnableDefaultCompileItems>false</EnableDefaultCompileItems><UseSharedCompilation>false</UseSharedCompilation><ImportDirectoryBuildProps>false</ImportDirectoryBuildProps><ImportDirectoryBuildTargets>false</ImportDirectoryBuildTargets><Deterministic>true</Deterministic></PropertyGroup><ItemGroup>${files.map(row=>'<Compile Include="'+path.basename(row.path)+'"/>').join('')}</ItemGroup><Target Name="RecordPeerInputs" AfterTargets="CoreCompile"><WriteLinesToFile File="$(MSBuildProjectDirectory)/evaluated-inputs.txt" Lines="@(Compile-&gt;'Compile&#x9;%(FullPath)');@(ReferencePath-&gt;'Reference&#x9;%(FullPath)');@(Analyzer-&gt;'Analyzer&#x9;%(FullPath)')" Overwrite="true" Encoding="UTF-8"/></Target></Project>\n`);
 const nuget=write('NuGet.Config','<configuration><packageSources><clear /></packageSources></configuration>\n');
 const env=claimedPeerBuildEnv(dir,dotnetRoot);
 const run=(name,args)=>{
  const timeoutMs=stageTimeout(60000,'managed-'+name);
  const started=performance.now();
  const r=runSync(dotnet,args,{env,cwd:dir,encoding:'utf8',windowsHide:true,timeout:timeoutMs});
  write(name+'-timing.json',JSON.stringify({timeoutMs,elapsedMs:performance.now()-started,exit:r.status,error:r.error?.message})+'\n');
  write(name+'.log',(r.stdout??'')+'\n'+(r.stderr??''));
  assert(!r.error&&r.status===0,name+' failed: '+path.join(dir,name+'.log'));
  return (r.stdout??'').trim();
 };
 const sdk=run('version',['--version']);assert.match(sdk,/^10\.0\.\d+$/);
 const argumentsUsed=['build',project,'--configuration','Release','--configfile',nuget,'--nologo','--disable-build-servers'];
 run('build',argumentsUsed);
 const inputs=fs.readFileSync(path.join(dir,'evaluated-inputs.txt'),'utf8').replace(/^\uFEFF/,'').split(/\r?\n/).filter(Boolean).map(row=>{
  const [kind,filename]=row.split('\t');assert(['Compile','Reference','Analyzer'].includes(kind)&&path.isAbsolute(filename));
  return {kind,...pin(filename)};
 });
 for(const input of files)assert.equal(inputs.filter(row=>row.kind==='Compile'&&row.path===input.path&&row.sha256===input.sha256).length,1);
 assert(inputs.some(row=>row.kind==='Reference'));
 assert.deepEqual(pin(dotnet),tool);
 const output=path.join(dir,'bin','Release','net10.0'),dll=path.join(output,'Peer.dll');
 const binaries=['Peer.dll','Peer.runtimeconfig.json','Peer.deps.json'].map(name=>pin(path.join(output,name)));
 const manifest=write('MANAGED-CLAIM-BUILD.json',JSON.stringify({sdk,tool,argumentsUsed,project:pin(project),nuget:pin(nuget),inputs,binaries},null,2)+'\n');
 return {dotnet,dll,manifest:pin(manifest)};
}
