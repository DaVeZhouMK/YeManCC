// Executes fixed current HC arithmetic and compares unchanged native decoder.
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {spawnSync} from 'node:child_process';import {createHash} from 'node:crypto';
import {currentLegionPrimary} from './fixtures/hc_current_legion_banks/current_primary.mjs';import {executeCSharpOracle} from './fixtures/legion_input_protocol/execute-oracle.mjs';import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),ws=path.resolve(repo,'../../..');
import {withMotionOutput,calibrationFixtureChildEnvironment} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import {resolveHwinfoOutput} from './fixtures/hwinfo_fixture_output.mjs';
const args=process.argv.slice(2);
if(args.length&&(args.length!==2||args[0]!=='--out'||!args[1]||args[1].startsWith('--')))
 throw Error('Usage: [--out fresh-Sim-child]');
const requested=args.length?resolveHwinfoOutput(path.resolve(args[1])):undefined;
// Missing or incompatible historical sources must not create a failure tree.
const primary=currentLegionPrimary(ws);
const sdk=path.join(ws,'Environment/Toolchains/dotnet-sdk/10.0.400');
for(const rel of ['dotnet.exe','sdk/10.0.400/Roslyn/bincore/csc.dll','packs/Microsoft.NETCore.App.Ref/10.0.11/ref/net10.0/System.Runtime.dll','shared/Microsoft.NETCore.App/10.0.11/coreclr.dll'])
 if(!fs.existsSync(path.join(sdk,rel)))throw Error('Missing offline Legion toolchain: '+rel);
await withMotionOutput(ws,requested,async(out,retained)=>{
const env={...calibrationFixtureChildEnvironment(out),DOTNET_CLI_HOME:out,DOTNET_ROOT:sdk,DOTNET_ROOT_X64:sdk,DOTNET_MULTILEVEL_LOOKUP:"0",
 DOTNET_SKIP_FIRST_TIME_EXPERIENCE:'1',DOTNET_GENERATE_ASPNET_CERTIFICATE:'false',
 DOTNET_CLI_TELEMETRY_OPTOUT:'1',DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE:'1',
 NUGET_PACKAGES:path.join(out,'packages'),NUGET_HTTP_CACHE_PATH:path.join(out,'http')};
const sourceDir=path.join(out,'native');fs.mkdirSync(sourceDir);const result={schema:1,status:'running',sourceCommit:'a250b19a4b7e29dac3b383f2d1ac517d1af43e4e',configurations:[],hardwareIo:false,newProductDlls:[]},save=()=>fs.writeFileSync(path.join(out,'RESULT.json'),JSON.stringify(result,null,2)+'\n'),sha=b=>createHash('sha256').update(b).digest('hex');
function run(exe,args,log,cwd=out){const r=spawnSync(exe,args,{cwd,env,windowsHide:true,encoding:'utf8',timeout:60000,maxBuffer:4e6});fs.writeFileSync(path.join(out,log),(r.stdout||'')+(r.stderr||'')+(r.error?.stack||''));return r;}const success=(r,label)=>{if(r.status!==0)throw Error(label+': '+r.status+' '+(r.stdout+r.stderr).slice(0,900));return r.stdout;};save();
try{result.primary=primary.files.map(({text,...r})=>r);result.currentHcDualSourceLoop=primary.dualSourceLoop;result.currentHcPerBankProcessMotion=primary.perBankProcessingInHc;result.upstreamTablet2GzTodo=primary.secondGenerationGzTodo;result.oracle=executeCSharpOracle(primary,out,sourceDir,run,success,sdk);const header=fs.readFileSync(path.join(repo,'native/legion_input_protocol.h'));fs.writeFileSync(path.join(sourceDir,'legion_input_protocol.h'),header);fs.copyFileSync(path.join(repo,'tools/fixtures/legion_input_protocol/harness.cpp'),path.join(sourceDir,'harness.cpp'));result.nativeHeaderSha256=sha(header);
for(const [name,flags]of [['Release','/O2 /MD /DNDEBUG'],['Checked','/Od /RTC1 /MDd /D_DEBUG /D_ITERATOR_DEBUG_LEVEL=2']]){const dir=path.join(out,name);fs.mkdirSync(dir);const exe=path.join(dir,'protocol.exe'),cmd=path.join(dir,'build.cmd');fs.writeFileSync(cmd,calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat')+`cl /nologo /std:c++17 /utf-8 /EHsc /fp:precise ${flags} "${path.join(sourceDir,'harness.cpp')}" /Fe"${exe}" /Fo"${path.join(dir,'protocol.obj')}"\r\nexit /b %errorlevel%\r\n`);success(run('cmd.exe',['/d','/c',cmd],name+'-build.log',dir),'Native '+name);const output=success(run(exe,[],name+'-run.log',dir),'Execute '+name),m=output.match(/SUMMARY cases=(\d+) checks=(\d+)/);if(!m)throw Error('Expected semantic summary');result.configurations.push({name,cases:Number(m[1]),checks:Number(m[2])});}
if(sha(fs.readFileSync(path.join(repo,'native/legion_input_protocol.h')))!==result.nativeHeaderSha256)throw Error('Decoder changed during proof');result.status='pass';save();console.log(JSON.stringify({status:result.status,out:retained?out:null,oracleVectors:result.oracle.vectors,configurations:result.configurations,currentDualLoop:result.currentHcDualSourceLoop,tablet2GzTodo:result.upstreamTablet2GzTodo},null,2));}catch(e){result.status='fail';result.error=e.stack;save();console.error(e.stack);if(retained)console.error(out);process.exitCode=1;}
});
