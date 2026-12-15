// Compile the exact historical/current header against deterministic receipts.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolveHwinfoBaseline, withHwinfoFixtureOutput } from './fixtures/hwinfo_fixture_output.mjs';
import { extract } from './fixtures/legion_motion_consumer/extract_main.mjs';

const currentOnly=process.argv[2]==='--current-only';
assert.equal(process.argv.length,currentOnly?3:2,'Expected --current-only or no arguments');
const root=process.cwd().replaceAll('\\','/');
const historical=currentOnly?null:resolveHwinfoBaseline(
 process.env.YMCC_FRAME_BEFORE_HEADER||path.resolve('../../../Build/Tasks/YMCC-Steam-HUD-Probe/hwinfo-producer-budget-20261016/before/native/monitor_frame_output.h'),
 '4b1684cf561fc5831759c19a1bed6280ff867649fd6c826aa9537da3ae3e502e');
const explicit=process.env.YMCC_HWINFO_ACQUISITION_OUT;
function runFixture(evidence){
 const receipt=evidence&&path.join(evidence,'FRAMES-RESULT.json');
 if(receipt)assert(!fs.existsSync(receipt),'Refusing to overwrite existing frame receipt');
 return withHwinfoFixtureOutput(undefined,'acquisition-frames',(out,env)=>{
  for(const key of Object.keys(env))if(/^(CL|_CL_|LINK|_LINK_|LIBPATH|VSCMD_DEBUG)$/i.test(key))delete env[key];
  const results={};
  const fixture=path.join(root,'tools/monitor_acquisition_frames_selftest.cpp');
  const fixtureBytes=fs.readFileSync(fixture);
  const workerFile=path.join(root,'native/main.cpp');
  const workerBytes=fs.readFileSync(workerFile);
  const main=workerBytes.toString('utf8');
  const worker=extract(main,'nativeMonitorLoop').code;
  const setMode=extract(main,'nativeMonitorSetMode').code;
  const resetBlock=worker.match(/^        if \(iterFpsEpoch != lastFpsEpoch\) \{[\s\S]*?^        \}/gm);
  const updateLine=setMode.match(/^    if \(wasFps != g_nativeMonitorFps\) \+\+g_nativeMonitorFpsEpoch;$/gm);
  const idleDiscard=worker.match(/^        if \(!fps\) ymcc::monitorsnapshot::discard\(monitorFpsText\);$/gm);
  assert(resetBlock?.length===1&&updateLine?.length===1&&idleDiscard?.length===1,'Missing unique FPS epoch source');
  const vc='C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';
  const check=(result,stage)=>{if(result.error)throw result.error;assert.equal(result.status,0,`${stage}\n${result.stdout??''}${result.stderr??''}`);};
  for(const side of currentOnly?['after']:['before','after']){
   const dir=`${out}/${side}`;fs.mkdirSync(dir);
   const source=side==='before'?historical:path.join(root,'native/monitor_frame_output.h');
   const bytes=fs.readFileSync(source), sha=createHash('sha256').update(bytes).digest('hex');
   if(side==='before')assert.equal(sha,'4b1684cf561fc5831759c19a1bed6280ff867649fd6c826aa9537da3ae3e502e');
   const options={cwd:dir,env,encoding:'utf8',windowsHide:true,maxBuffer:3e6};
   fs.writeFileSync(`${dir}/selected_frame_output.h`,bytes);
   if(side==='after'){
    fs.writeFileSync(`${dir}/monitor_fps_epoch_update.inc`,updateLine[0]);
    fs.writeFileSync(`${dir}/monitor_fps_epoch_reset.inc`,resetBlock[0]);
    fs.writeFileSync(`${dir}/monitor_fps_idle_discard.inc`,idleDiscard[0]);
   }
   const batch=`${dir}/compile.cmd`;
   fs.writeFileSync(batch,`@echo off\r\ncall "${vc}" >nul\r\nif errorlevel 1 exit /b %ERRORLEVEL%\r\ncl /nologo /std:c++20 /EHsc /utf-8 /MT /O2 /DUNICODE /D_UNICODE ${side==='before'?'/DYMCC_BEFORE_PRIORITY ':'/DYMCC_WORKER_FPS_EPOCH_REPLAY '}/DYMCC_FRAME_OUTPUT_HEADER=\\"selected_frame_output.h\\" /I"${dir}" /I"${root}/native" "${fixture}" /Fo"${dir}/frames.obj" /Fe"${dir}/frames.exe"\r\nexit /b %ERRORLEVEL%\r\n`);
   check(spawnSync('cmd.exe',['/d','/s','/c',`""${batch}""`],{...options,windowsVerbatimArguments:true,timeout:45000}),`${side} compile`);
   const resultFile=`${dir}/result.json`;
   check(spawnSync(`${dir}/frames.exe`,[resultFile],{...options,timeout:10000}),`${side} run`);
   const result=JSON.parse(fs.readFileSync(resultFile,'utf8'));
   assert(result.ok===true&&result.checks===(side==='before'?14:31)&&result.cases.length===result.checks&&result.cases.every(test=>test.ok===true));
   assert(fs.readFileSync(source).equals(bytes)&&fs.readFileSync(fixture).equals(fixtureBytes)&&
     fs.readFileSync(workerFile).equals(workerBytes),'Frame fixture inputs changed');
   results[side]={...result,sourceSha256:sha};
  }
  const result={ok:true,...results,baselineStatus:currentOnly?'NOT_RUN':'PASS',realHardwareReads:false,realRtssMappingReads:false,
    workerEpochSourceSha256:createHash('sha256').update(updateLine[0]).update(resetBlock[0]).update(idleDiscard[0]).digest('hex')};
  if(receipt)fs.writeFileSync(receipt,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({ok:true,baseline:result.baselineStatus,currentChecks:result.after.checks,currentHeaderSha256:result.after.sourceSha256,fpsEpochAllocations:result.after.packets["fps-epoch-allocations"]}));
 });
}
if(explicit)withHwinfoFixtureOutput(explicit,'acquisition-frames-receipt',runFixture);
else runFixture(null);
