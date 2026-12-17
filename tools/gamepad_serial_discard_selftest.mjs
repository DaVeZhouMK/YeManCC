import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {extract} from './fixtures/legion_motion_consumer/extract_main.mjs';
import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';

const owned=process.argv.length===4&&process.argv[3]==='--owned';
assert(process.argv.length===3||owned,'Expected a new evidence directory and optional --owned');
const root=path.resolve(import.meta.dirname,'..'), out=path.resolve(process.argv[2]);
const fixture=path.join(root,'tools/fixtures/gamepad_serial_discard.cpp');
if(owned){
 const {simulationCorePath}=await import('./ymcc_sim/global/release-host-environment.mjs');
 const {runWithWallBudget}=await import('./ymcc_sim/optimization/execution-budget.mjs');
 const coreRoot=simulationCorePath(), evidence=simulationCorePath('Evidence'),relative=path.relative(evidence,out);
 assert(relative&&relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative),'Owned output must be under core Evidence');
 for(let cursor=out;;cursor=path.dirname(cursor)){
  const stat=fs.lstatSync(cursor,{throwIfNoEntry:false});
  if(stat){
   assert.equal(path.relative(cursor,fs.realpathSync.native(cursor)),'','Owned output must not traverse a redirected path');
   assert(cursor!==out,'Owned output must be fresh');
   assert(stat.isDirectory(),'Owned output ancestor must be a directory');
  }
  if(cursor===evidence||path.relative(evidence,cursor)==='')break;
 }
 const sourceInputs=[import.meta.filename,fixture,...['native/main.cpp','native/gamepad_serial_job.h','deps/json/json.hpp','tools/fixtures/legion_motion_consumer/extract_main.mjs','tools/fixtures/hc_reviewed_calibration/toolchain.mjs'].map(file=>path.join(root,file))];
 const {exitCode,result}=await runWithWallBudget([],{repoRoot:root,coreRoot,outDir:out,budgetMs:95000,
  command:{executable:process.execPath,args:[import.meta.filename,path.join(out,'fixture')],sourceInputs}});
 process.exit(exitCode===0&&!result.resourceNaturalZeroVerified?1:exitCode);
}
const main=fs.readFileSync(path.join(root,'native/main.cpp'));
fs.mkdirSync(out);
const started=performance.now(), totalBudgetMs=75000;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function execute(stage,program,args,stageBudgetMs){
 const timeout=Math.min(stageBudgetMs,Math.floor(totalBudgetMs-(performance.now()-started)));
 assert(timeout>0,'Serial discard total budget exhausted before '+stage);
 const begin=performance.now();
 const run=spawnSync(program,args,{encoding:'utf8',windowsHide:true,timeout});
 fs.writeFileSync(path.join(out,stage+'.log'),(run.stdout??'')+'\n'+(run.stderr??''));
 fs.writeFileSync(path.join(out,stage+'-process.json'),JSON.stringify({stage,timeoutMs:timeout,elapsedMs:performance.now()-begin,exitCode:run.status,signal:run.signal,error:run.error?.code??null},null,2));
 assert(run.status===0&&!run.error&&!run.signal,stage+' failed: '+out);
 return run;
}
const symbols=['reportDiscardedMouseShortcut','gamepadSerialStartLocked','gamepadSerialSubmit','gamepadSerialStop'];
const text=main.toString('utf8');
const event=text.match(/^struct GamepadSerialEvent \{[\s\S]*?^\};/m);
assert.ok(event,'Missing production serial event');
const kind=text.match(/enum class SerialJobKind\s*\{[^}]+\};/);
assert.ok(kind,'Missing production serial kind');
const deadline=text.match(/^struct FeedbackStopDeadline\s*\{[^{}]*\};/m);
assert.ok(deadline,'Missing production feedback deadline');
fs.writeFileSync(path.join(out,'gamepad_serial_feedback_deadline.inc'),deadline[0]+'\n');
fs.writeFileSync(path.join(out,'gamepad_serial_discard_consumer.inc'),['namespace ymcc::gyro_telemetry { struct Record {}; }',event[0],kind[0],...symbols.map(name=>extract(text,name).code)].join('\n'));
const preamble=calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat');
const cmd=preamble+`set "CL="\r\nset "_CL_="\r\ncl /nologo /std:c++20 /utf-8 /EHsc /W4 /WX /O2 /MD /I"${out}" /I"${root}/native" /I"${root}/deps/json" "${fixture}" /Fo"${out}/test.obj" /Fe"${out}/test.exe" ole32.lib\r\nexit /b %errorlevel%\r\n`;
const compile=path.join(out,'compile.cmd');
fs.writeFileSync(compile,cmd);
execute('build','cmd.exe',['/d','/c',compile],60000);
const cases=['stop','worker-closing','claim-refused'].map(scenario=>{
 const run=execute(scenario,path.join(out,'test.exe'),[scenario],15000);
 return JSON.parse(run.stdout);
});
assert(performance.now()-started<=totalBudgetMs,'Serial discard total budget exceeded');
fs.writeFileSync(path.join(out,'result.json'),JSON.stringify({mainSha256:sha(main),symbols,cases,totalBudgetMs,elapsedMs:performance.now()-started},null,2));
console.log(JSON.stringify(cases.map(({scenario,checks,cancellations})=>({scenario,checks,cancellations:cancellations.length}))));
