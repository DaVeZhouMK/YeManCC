import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {hash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {startOwnedRawProducer} from '../decky-persistent-lifecycle/raw-owned-producer.mjs';
import {REPO} from './adapter.mjs';
import {readNativeExitTools} from './tool-profile.mjs';

export async function isolatedCompile({argv,cwd,env,deadline}, {powershellPin} = {}) {
const core=path.resolve(REPO,'../../../Testing/YMCC/Evidence');
const relative=path.relative(core,cwd);
assert(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative)&&fs.realpathSync.native(cwd)===cwd,'COMPILER_EVIDENCE_SCOPE');
const tools=readNativeExitTools(REPO), compiler=tools.native.compiler;
assert.equal(argv[0],compiler);
const host=path.join(REPO,'tools/ymcc_sim/global/host-process.ps1');
const pin=file=>{const b=fs.readFileSync(file);return {path:file,bytes:b.length,sha256:hash('sha256',b)};};
const powershell=powershellPin?.path??path.resolve(REPO,'../../../Environment/Toolchains/PowerShell/7.4.6/pwsh.exe');
assert(path.isAbsolute(powershell)&&path.basename(powershell).toLowerCase()==='pwsh.exe'&&fs.realpathSync.native(powershell).toLowerCase()===powershell.toLowerCase(),'COMPILER_POWERSHELL_PATH');
const launcherPin=pin(powershell);
if(powershellPin)assert.equal(launcherPin.sha256,powershellPin.sha256,'COMPILER_POWERSHELL_IDENTITY');
const tip=pin(path.join(path.dirname(compiler),'vctip.exe'));
assert(tools.files.some(row=>row.path.toLowerCase()===tip.path.toLowerCase()&&row.sha256===tip.sha256),
 'COMPILER_TELEMETRY_TOOL_NOT_PINNED');
const born=spawnSync(powershell,['-NoProfile','-Command',`(Get-Process -Id ${process.pid}).StartTime.ToUniversalTime().Ticks`],{encoding:'utf8',timeout:5000,windowsHide:true});
assert.equal(born.status,0);
const start=Date.now(), budget=deadline-start-1000;
assert(Number.isSafeInteger(budget)&&budget>5000&&budget<=120000,'COMPILER_BUDGET');
const stdoutPath=path.join(cwd,'compiler.stdout.log'),stderrPath=path.join(cwd,'compiler.stderr.log');
const producer=startOwnedRawProducer({id:'exit-fixture-compile',program:compiler,args:argv.slice(1),cwd,env,host,powershell,
 ownerStartTicks:born.stdout.trim(),directory:path.join(cwd,'compiler-owned'),stdoutPath,stderrPath,
 deadlineEpochMs:start+budget,allocatedAtEpochMs:start,parentStartedAtEpochMs:start,parentBudgetMs:budget,
 originalBudgetMs:budget,parentRemainingBeforeMs:budget,cleanupReserveMs:5000,sourceInputs:[pin(host)],
 toolArtifacts:[pin(compiler),launcherPin,tip],toolCleanupPolicy:{kind:'MSVC_VCTIP_AFTER_ROOT_EXIT',maximumProcesses:1,program:tip}});
const result=await producer.wait();
fs.writeFileSync(path.join(cwd,'COMPILER-PROCESS.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
assert.equal(result.error,null);
return {stdout:fs.readFileSync(stdoutPath,'utf8'),stderr:fs.readFileSync(stderrPath,'utf8'), exitCode:result.exitCode};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const request=fs.readFileSync(0,'utf8');
 assert(request.length<=65536,'COMPILER_REQUEST_LIMIT');
 const result=await isolatedCompile(JSON.parse(request));
 process.stdout.write(result.stdout);
 process.stderr.write(result.stderr);
 process.exitCode=result.exitCode;
}
