import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {withMotionOutput,calibrationFixtureChildEnvironment,calibrationToolchainPreamble} from './hc_reviewed_calibration/toolchain.mjs';

const repo=path.resolve(import.meta.dirname,'../..');
const vcvars=process.env.YMCC_VCVARS64 || 'C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';
const cpp=fs.readFileSync(0);
if(!cpp.length || cpp.length>2*1024*1024)throw Error('Missing or oversized focus fixture');
await withMotionOutput(path.resolve(repo,'../../..'),process.argv[2],async out=>{
  const base='hwinfo_return_focus_native_selftest';
  fs.writeFileSync(path.join(out,base+'.cpp'),cpp);
  const script=calibrationToolchainPreamble(vcvars)+
    'cl /nologo /std:c++20 /utf-8 /EHsc /MT /W3 '+base+'.cpp /I"'+path.join(repo,'native')+'" /Foselftest.obj /Fe'+base+'.exe\r\n'+
    'if errorlevel 1 exit /b 1\r\n'+base+'.exe\r\nexit /b %errorlevel%\r\n';
  fs.writeFileSync(path.join(out,'run-hwinfo-return-focus-selftest.cmd'),script);
  const result=spawnSync('cmd.exe',['/d','/c','run-hwinfo-return-focus-selftest.cmd'],{
    cwd:out,env:calibrationFixtureChildEnvironment(out),windowsHide:true,timeout:90000});
  if(result.error)throw result.error;
  const log=Buffer.concat([result.stdout,result.stderr]);
  fs.writeFileSync(path.join(out,'selftest.log'),log);
  process.stdout.write(log);
  process.exitCode=result.status??1;
});
