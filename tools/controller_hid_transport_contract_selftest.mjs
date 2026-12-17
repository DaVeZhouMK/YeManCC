import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const runner=fileURLToPath(import.meta.url), repo=path.resolve(path.dirname(runner),'..');
const workspace=path.resolve(repo,'../../..');
const recovery=path.join(workspace,'Build/Validation/HC-ModelCapabilities-20261017/ControllerMotion/ProtocolRecovery');
import {withMotionOutput} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
const args=process.argv.slice(2);
const historicalOnly=args[0]==='--historical-only';
if(historicalOnly)args.shift();
assert(!args.length||(args.length===2&&args[0]==='--out'&&args[1]),'Use [--historical-only] [--out NEW_DIRECTORY]');
const dirRef=path.join(repo,'tools/fixtures/controller_hid_transport_contract');
const pinned={
 'HidDevice.cs':'2cfb502d9be6932bfbbed90302029d80216d352a4331b245b0c5a054ec4c48a8',
 'HidDeviceInputReceivedEventArgs.cs':'40647128cc105fa0a30c6165acfa797164fd22a4edb25c6075699e2bdb8e131f'
};
const load=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const blob=b=>crypto.createHash('sha1').update(Buffer.from(`blob ${b.length}\0`)).update(b).digest('hex');
const treeBytes=fs.readFileSync(path.join(repo,'tools/fixtures/controller_motion_calibration/reference/historical-tree.json'));
assert.equal(sha(treeBytes),'01759f37346995b3f981d4b9aa5f648520e6e87f2d396dff863e300d153f71fe');
const tree=JSON.parse(treeBytes);
assert(!tree.truncated&&tree.sha==='06c0b9544db2b1f39abf9cd3796225ccfb096103');
for(const [name,hash] of Object.entries(pinned)){
 const bytes=fs.readFileSync(path.join(dirRef,name+'.in'));
 assert.equal(sha(bytes),hash);
 assert.equal(blob(bytes),tree.tree.find(row=>row.path==='hidapi.net/'+name).sha);
}
const binaries=historicalOnly?null:load(path.join(recovery,'shipped-binaries.json'));
const dotnet=path.join(workspace,'Environment/Toolchains/dotnet-sdk/10.0.400/dotnet.exe');
await withMotionOutput(workspace,args[1],async(out,retained)=>{
const fixturePath=path.join(repo,'tools/fixtures/controller_hid_transport_contract/harness.cs');
const fixture=fs.readFileSync(fixturePath,'utf8');
const receipt={schema:1,status:'running',startedAt:new Date().toISOString(),
  scope:'static reference source methods executed only with an in-memory native-read substitute',
  productionChanged:false,shippedAssembliesExecuted:false,hidDeviceAccess:false,threadCreated:false,
  ymccRuntimeBugProven:false,sources:[],configurations:[],runnerSha256:sha(fs.readFileSync(runner)),fixtureSha256:sha(fixture)};
const save=()=>fs.writeFileSync(path.join(out,'RESULT.json'),JSON.stringify(receipt,null,2)+'\n');
function method(source,signature){
  const start=source.indexOf(signature); assert(start>=0,`missing ${signature}`);
  assert.equal(source.indexOf(signature,start+1),-1,`ambiguous ${signature}`);
  const open=source.indexOf('{',start); let depth=0;
  for(let i=open;i<source.length;++i){if(source[i]==='{')++depth;else if(source[i]==='}'&&--depth===0)return source.slice(start,i+1);}
  throw Error(`unterminated ${signature}`);
}
function run(args,cwd,log){
  const result=spawnSync(dotnet,args,{cwd,encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:2*1024*1024,
    env:{...process.env,DOTNET_CLI_TELEMETRY_OPTOUT:'1',DOTNET_NOLOGO:'1',DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE:'true',MSBUILDDISABLENODEREUSE:'1',NUGET_PACKAGES:path.join(out,'packages'),DOTNET_CLI_HOME:path.join(out,'dotnet-home')}});
  fs.writeFileSync(path.join(cwd,log),(result.stdout||'')+(result.stderr||''));
  if(result.error)throw result.error;assert.equal(result.status,0,`${log} exited ${result.status} ${(result.stdout+result.stderr).slice(0,650)}`);return result.stdout;
}
try {
  for(const variant of historicalOnly?['historical']:['historical','shipped-decompiled']){
    const historical=variant==='historical';
    const file=name=>historical?path.join(dirRef,name+'.in'):path.join(recovery,'decompiled/hidapi.net/hidapi',name);
    const sourcePath=file('HidDevice.cs'),eventPath=file('HidDeviceInputReceivedEventArgs.cs');
    const source=fs.readFileSync(sourcePath,'utf8'),event=fs.readFileSync(eventPath,'utf8');
    if(historical){assert.equal(sha(source),pinned['HidDevice.cs']);assert.equal(sha(event),pinned['HidDeviceInputReceivedEventArgs.cs']);}
    else {const bin=binaries.find(row=>row.name==='hidapi.net.dll');assert.equal(sha(fs.readFileSync(bin.copied)),bin.sha256);}
    const signatures=['public byte[] Read(int timeout = 100)','public int Read(byte[] buffer, int timeout = 100)','private void ReadLoop()'];
    const methods=signatures.map(signature=>({signature,code:method(source,signature)}));
    receipt.sources.push({variant,path:sourcePath,sha256:sha(source),eventPath,eventSha256:sha(event),
      methods:methods.map(m=>({signature:m.signature,sha256:sha(m.code)}))});save();
    const dir=path.join(out,variant);fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir,'Program.cs'),fixture.replace('// REFERENCE_METHODS',methods.map(m=>m.code).join('\n')));
    fs.writeFileSync(path.join(dir,'HidDeviceInputReceivedEventArgs.cs'),event);
    fs.writeFileSync(path.join(dir,'NuGet.Config'),'<configuration><packageSources><clear /></packageSources></configuration>\n');
    fs.writeFileSync(path.join(dir,'TransportContract.csproj'),'<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework><ImplicitUsings>disable</ImplicitUsings><Nullable>disable</Nullable><EnableNETAnalyzers>false</EnableNETAnalyzers></PropertyGroup></Project>\n');
    for(const configuration of ['Release','Debug']){
      run(['build','TransportContract.csproj','--configuration',configuration,'--nologo','--verbosity','quiet','-p:UseSharedCompilation=false','--configfile',path.join(dir,'NuGet.Config')],dir,`${configuration}-build.log`);
      const text=run([path.join(dir,'bin',configuration,'net10.0/TransportContract.dll')],dir,`${configuration}-run.log`);
      const result=JSON.parse(text.trim());assert.equal(result.status,'pass');assert.equal(result.checks,601);assert.equal(result.shortReports,118);
      receipt.configurations.push({variant,configuration,...result});save();
    }
  }
  receipt.status='pass';receipt.finishedAt=new Date().toISOString();save();
  console.log(JSON.stringify({status:receipt.status,configurations:receipt.configurations.map(x=>({variant:x.variant,configuration:x.configuration,checks:x.checks})),historicalOnly,out:retained?out:null}));
} catch(error){receipt.status='failed';receipt.error=error.stack;save();throw error;}
});
