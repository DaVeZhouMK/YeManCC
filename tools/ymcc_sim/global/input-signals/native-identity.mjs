import fs from 'node:fs';import path from 'node:path';import {execFile} from 'node:child_process';
import {calibrationToolchainPreamble} from '../../../fixtures/hc_reviewed_calibration/toolchain.mjs';
import {bootFixtureChildEnvironment,displayOwnerDirectory} from '../../../boot_modes_fixture/harness.mjs';
import {INPUT_MODULE,need,fileHash,fileKey,readJson,parseInputLibraries,authorizeInputFile} from './inputs.mjs';
import {save,saveInputBytes} from './identity.mjs';
const quote=value=>{need(!/["\r\n%]/.test(value),'INPUT_UNSAFE_BUILD_PATH');return '"'+value+'"';};
export function runObservedInputTool(session,name,executable,args,options={}){
 authorizeInputFile(session.declaration,executable,'executed-tool');
 const cwd=displayOwnerDirectory(options.cwd??session.directory);
 const env=bootFixtureChildEnvironment(cwd,options.env);
 return new Promise((resolve,reject)=>{
  const startedAt=new Date().toISOString();
  const child=execFile(executable,args,{windowsHide:true,encoding:null,timeout:60000,maxBuffer:8*1024*1024,...options,cwd,env},(error,stdout,stderr)=>{
   const exitCode=typeof error?.code==='number'?error.code:error?null:0;
   const outcome={exitCode,error:error&&typeof error.code!=='number'?{code:error.code??null,message:error.message}:null,signal:error?.signal??null,killed:error?.killed??false,outputTruncated:['ENOBUFS','ERR_CHILD_PROCESS_STDIO_MAXBUFFER'].includes(error?.code)};
   try{
    const out=saveInputBytes(path.join(session.directory,name+'.stdout.log'),stdout??Buffer.alloc(0));
    const err=saveInputBytes(path.join(session.directory,name+'.stderr.log'),stderr??Buffer.alloc(0));
    const record={program:executable,programSha256:fileHash(executable),args,cwd,pid:child.pid,startedAt,endedAt:new Date().toISOString(),...outcome,stdout:{path:out,sha256:fileHash(out)},stderr:{path:err,sha256:fileHash(err)}};
    save(path.join(session.directory,name+'.process.json'),record);
    resolve({record,stdout:stdout??Buffer.alloc(0),stderr:stderr??Buffer.alloc(0)});
   }catch(writeError){
    if(!error){reject(writeError);return;}
    const code=outcome.exitCode??outcome.signal??outcome.error?.code??'UNKNOWN';
    reject(Object.assign(Error('INPUT_NATIVE_TOOL_FAILED:'+name+':'+code,{cause:error}),{outcome,evidenceError:writeError}));
   }
  });
 });
}
export function linkerResponseArguments(){return '/link /verbose:lib';}
export function sourceDependenciesResponseArgument(file){return '/sourceDependencies '+quote(file);}
async function compile(session){const{repoRoot,declaration,directory}=session,tool=declaration.tool;need(process.platform===tool.platform,'INPUT_DECLARED_TOOLCHAIN_PLATFORM');const located=await runObservedInputTool(session,'vswhere',tool.vswhere,['-latest','-products','*','-requires','Microsoft.VisualStudio.Component.VC.Tools.x86.x64','-property','installationPath'],{timeout:10000});need(located.record.exitCode===0&&!located.record.error&&!located.record.signal,'INPUT_VSWHERE_FAILED');const install=located.stdout.toString('utf8').trim();need(fileKey(path.join(install,'VC/Auxiliary/Build/vcvars64.bat'))===fileKey(tool.vcvars),'INPUT_SELECTED_VCVARS_NOT_DECLARED');
 authorizeInputFile(declaration,tool.where,'build-shell-where-command');authorizeInputFile(declaration,tool.vcvars,'build-shell-vcvars');authorizeInputFile(declaration,tool.compiler,'command-selected-compiler');authorizeInputFile(declaration,tool.linker,'declared-compiler-linker');
 const dir=path.join(directory,'native');fs.mkdirSync(dir);const executable=path.join(dir,'input-mailbox.exe'),source=path.join(repoRoot,INPUT_MODULE,'native-mailbox.cpp'),deps=path.join(dir,'source-dependencies.json'),response=path.join(dir,'compile.rsp'),command=path.join(dir,'compile.cmd'),compilerPath=path.join(dir,'compiler-path.txt');
 const args=['/nologo','/std:c++17','/EHsc','/O1','/utf-8',`/I${quote(repoRoot)}`,quote(source),`/Fe:${quote(executable)}`,`/Fo:${quote(path.join(dir,'input-mailbox.obj'))}`,sourceDependenciesResponseArgument(deps),linkerResponseArguments()];fs.writeFileSync(response,args.join('\r\n'));
 fs.writeFileSync(command,calibrationToolchainPreamble(tool.vcvars)+'set "CL="\r\nset "_CL_="\r\nset "LINK="\r\nset "_LINK_="\r\nwhere cl.exe > compiler-path.txt\r\nif errorlevel 1 exit /b 1\r\ncl.exe @compile.rsp\r\nexit /b %errorlevel%\r\n');
 const result=await runObservedInputTool(session,'native-compile',tool.commandProcessor,['/d','/c','compile.cmd'],{cwd:dir});need(result.record.exitCode===0&&!result.record.error&&!result.record.signal&&!result.record.killed,'INPUT_NATIVE_COMPILE_FAILED');const actualCompiler=fs.readFileSync(compilerPath,'utf8').trim().split(/\r?\n/)[0];need(fileKey(actualCompiler)===fileKey(tool.compiler),'INPUT_ACTUAL_COMPILER_IDENTITY');authorizeInputFile(declaration,actualCompiler,'actual-command-selected-compiler');
 const dependency=readJson(deps);need(dependency?.Data?.Source&&fileKey(dependency.Data.Source)===fileKey(source)&&Array.isArray(dependency.Data.Includes)&&dependency.Data.Includes.length>0,'INPUT_NATIVE_DEPENDENCY_GRAPH_MISSING');const headers=[authorizeInputFile(declaration,dependency.Data.Source,'actual-native-source'),...dependency.Data.Includes.map(file=>authorizeInputFile(declaration,file,'actual-native-header'))],libraries=parseInputLibraries(result.stdout,result.stderr).map(row=>({...row,...authorizeInputFile(declaration,row.path,row.role)}));
 const identity={schemaVersion:1,status:'PASS',compiler:{path:actualCompiler,sha256:fileHash(actualCompiler),selectionRecord:compilerPath},buildShellProcess:path.join(directory,'native-compile.process.json'),compilerPidObserved:false,linker:{path:tool.linker,sha256:fileHash(tool.linker),provenance:'declared-msvc-compilation-toolchain-not-os-process-trace'},dependency:{path:deps,sha256:fileHash(deps)},headers,libraries,commandFile:{path:command,sha256:fileHash(command)},responseFile:{path:response,sha256:fileHash(response)},executable:{path:executable,sha256:fileHash(executable)},scope:'Actual sourceDependencies and ordered link searches/references; compiler support files are declared, not claimed as an OS loaded-module graph.'};save(path.join(dir,'compiler-inputs.json'),identity);return{executable,executableSha256:fileHash(executable),inputs:headers,adapter:{path:INPUT_MODULE+'/native-mailbox.cpp',sha256:fileHash(source)},identity};}
export async function compileInputMailbox(session){session.nativePromise??=compile(session);session.native=await session.nativePromise;need(fileHash(session.native.executable)===session.native.executableSha256,'INPUT_CACHED_NATIVE_EXECUTABLE_CHANGED');return session.native;}
