import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {monitorWorkspaceMsvc} from './monitor_workspace_msvc.mjs';
import {monitorReportJson,resolveHwinfoInput,withHwinfoFixtureOutput,withFreshFixtureOutput} from './hwinfo_fixture_output.mjs';

// One bounded compiler invocation and one local, inert fixture. Only a
// verified JSON result may leave the scratch directory.
export function runSmallMonitor({source,flags=[],timeout=45000,output,report='RESULT.json',parse,verify}){
 assert(/^[A-Za-z0-9_-]+\.json$/.test(report));
 const execute=()=>withHwinfoFixtureOutput(null,'monitor-native',dir=>{
  const {vc,env}=monitorWorkspaceMsvc(dir);
  const deadline=performance.now()+timeout;
  const run=(program,args)=>{
   const remaining=Math.floor(deadline-performance.now());
   assert(remaining>0,'Monitor fixture budget exhausted');
   const result=spawnSync(program,args,{cwd:dir,env,encoding:'utf8',maxBuffer:3e6,timeout:remaining,windowsHide:true});
   assert.ifError(result.error);
   assert.equal(result.status,0,((result.stdout||'')+(result.stderr||'')).slice(-3000));
   return result.stdout;
  };
  fs.writeFileSync(path.join(dir,'case.cpp'),source,{flag:'wx'});
  run(vc,['/nologo','/std:c++20','/utf-8','/EHsc',...flags,'/I'+path.resolve('native'),'case.cpp','/Focase.obj','/Fecase.exe']);
  const target=path.join(dir,'receipt.json');
  const stdout=run(path.join(dir,'case.exe'),parse?[]:[target]);
  let data;
  if(parse)data=parse(stdout);
  else{
   const input=resolveHwinfoInput(target);
   assert(fs.statSync(input).size<=1024*1024,'Oversize monitor receipt');
   data=JSON.parse(fs.readFileSync(input,'utf8'));
  }
  assert.equal(data.ok,true);
  verify?.(data);
  return data;
 });
 const finish=dir=>{
  const result=execute();
  const bytes=monitorReportJson(result);
  if(dir)fs.writeFileSync(path.join(dir,report),bytes,{flag:'wx'});
  return result;
 };
 return output?withFreshFixtureOutput(output,finish,{boundedOutput:true}):finish(null);
}
