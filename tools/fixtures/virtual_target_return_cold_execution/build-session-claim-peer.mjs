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

export function managedFingerprint(roots,stageTimeout=()=>{}){
 const buffer=Buffer.allocUnsafe(256*1024);
 const within=file=>roots.some(root=>{
  const rel=path.relative(root,file);
  return rel&&!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);
 });
 function fingerprint(filename,limit){
  assert(path.isAbsolute(filename)&&within(filename),'MANAGED_INPUT_OUTSIDE_ROOT');
  const stat=fs.lstatSync(filename,{bigint:true});
  assert(stat.isFile()&&!stat.isSymbolicLink()&&!path.relative(filename,fs.realpathSync.native(filename)),
    'MANAGED_INPUT_REDIRECTED');
  assert(stat.size<=128n*1024n**2n,'MANAGED_INPUT_LIMIT');
  if(limit!==undefined){
   assert(Number.isSafeInteger(limit)&&limit>0&&limit<=2*1024**2&&stat.size<=BigInt(limit),
    'MANAGED_CAPTURE_LIMIT');
  }
  const fd=fs.openSync(filename,'r');
  try{
   // Windows path stats may return dev=0; compare volume IDs between handle reads.
   const volume=fs.fstatSync(fd,{bigint:true}).dev;
   const check=()=>{
    const current=fs.fstatSync(fd,{bigint:true});
    assert.equal(current.dev,volume,'MANAGED_VOLUME_DRIFT');
    for(const key of ['ino','size','mtimeNs','ctimeNs'])assert.equal(current[key],stat[key],'MANAGED_INPUT_DRIFT');
   };
   check();
   const sum=crypto.createHash('sha256');
   const data=limit===undefined?null:Buffer.alloc(Number(stat.size));
   for(let left=Number(stat.size);left;){
    stageTimeout(1,'managed-hash');
    const n=fs.readSync(fd,buffer,0,Math.min(left,buffer.length),null);
    assert(n,'MANAGED_INPUT_TRUNCATED');
    sum.update(buffer.subarray(0,n));
    if(data)buffer.copy(data,data.length-left,0,n);
    left-=n;
   }
   check();
   const identity={path:filename,bytes:Number(stat.size),sha256:sum.digest('hex')};
   return data?{identity,data}:identity;
  }finally{fs.closeSync(fd);}
 }
 const pin=filename=>fingerprint(filename);
 pin.capture=(filename,limit=2*1024**2)=>fingerprint(filename,limit);
 return pin;
}

export function managedInputRows(data){
 const text=new TextDecoder('utf-8',{fatal:true}).decode(data);
 const rows=[];
 for(const [row] of text.matchAll(/[^\n]+/g)){
  if(row==='\r')continue;
  assert(rows.length<4096,'MANAGED_INPUT_ROW_LIMIT');
  const match=/^(Compile|Reference|Analyzer)\t([^\r\n\t]+)\r?$/.exec(row);
  assert(match&&path.isAbsolute(match[2]),'MANAGED_INPUT_ROW_INVALID');
  rows.push({kind:match[1],filename:match[2]});
 }
 return rows;
}

export function buildClaimedPeer(out,dotnetRoot,sources,stageTimeout=(cap)=>cap,runSync=spawnSync){
 const dir=path.join(out,'managed-peer'),dotnet=path.join(dotnetRoot,'dotnet.exe');
 const pin=managedFingerprint([dir,dotnetRoot],stageTimeout);
 const tool=pin(dotnet);
 fs.mkdirSync(dir);
 const write=(name,data)=>{
  const target=path.join(dir,name),size=Buffer.byteLength(data);
  assert(size<=2*1024**2,'MANAGED_WRITE_LIMIT');
  const {bsize,bavail}=fs.statfsSync(dir,{bigint:true});
  assert(bsize*bavail>=20n*1024n**3n+BigInt(size),'RECORD_STORAGE_RESERVE');
  fs.writeFileSync(target,data,{flag:'wx'});
  assert.equal(fs.statSync(target).size,size,'MANAGED_SHORT_WRITE');
  return target;
 };
 const sourcePin=managedFingerprint([path.join(out,'inputs')],stageTimeout);
 const files=claimedPeerSources.map(relative=>{
  const input=sources.find(row=>row.relative===relative);
  const captured=sourcePin.capture(input.snapshot);
  assert.equal(captured.identity.sha256,input.sha256,'Managed source changed before staging');
  const target=write(path.basename(relative),captured.data);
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
 // Parse the exact bytes hashed from the same handle, never reopen the list.
 const {identity:list,data}=pin.capture(path.join(dir,'evaluated-inputs.txt'));
 const inputs=managedInputRows(data).map(({kind,filename})=>({kind,...pin(filename)}));
 for(const input of files)assert.equal(inputs.filter(row=>row.kind==='Compile'&&row.path===input.path&&row.sha256===input.sha256).length,1);
 assert(inputs.some(row=>row.kind==='Reference'));
 assert.deepEqual(pin(dotnet),tool);
 const output=path.join(dir,'bin','Release','net10.0'),dll=path.join(output,'Peer.dll');
 const binaries=['Peer.dll','Peer.runtimeconfig.json','Peer.deps.json'].map(name=>pin(path.join(output,name)));
 const evidence={sdk,tool,argumentsUsed,project:pin(project),nuget:pin(nuget),list,inputs,binaries};
 const manifest=pin(write('MANAGED-CLAIM-BUILD.json',JSON.stringify(evidence,null,2)+'\n'));
 function verify(){
  for(const item of [manifest,tool,evidence.project,evidence.nuget,list,...inputs,...binaries]){
   const {path,bytes,sha256}=item;
   assert.deepEqual(pin(path),{path,bytes,sha256},'Managed replay drift: '+path);
  }
 }
 return {dotnet,dll,manifest,verify,inputCount:inputs.length};
}
