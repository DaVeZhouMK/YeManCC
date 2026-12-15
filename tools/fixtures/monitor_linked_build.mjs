import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {performance} from 'node:perf_hooks';
import {bootFixtureChildEnvironment,fixtureOutputDirectory,hash,repo} from '../boot_modes_fixture/harness.mjs';
import {pinMonitorBuild} from './baseline_build_storage.mjs';
import {monitorWorkspaceMsvc} from './monitor_workspace_msvc.mjs';

export function monitorPrefix(out){
  const generator='tools/monitor_memory_publication_selftest.mjs';
  const result=spawnSync(process.execPath,[generator,'--emit-source'],{
    cwd:repo,env:bootFixtureChildEnvironment(fixtureOutputDirectory(out)),encoding:'utf8',
    windowsHide:true,timeout:10000,maxBuffer:1024*1024,
  });
  assert.ifError(result.error);
  assert.equal(result.status,0,result.stderr);
  const parts=result.stdout.split('struct Row{');
  assert(parts.length===2&&parts[0].length>0,'Expected a single row boundary');
  return parts[0];
}

// Compile once per selected side. A failed scenario must keep its raw output
// and executable, but no longer needs the compiler's intermediate objects.
export function runMonitorBuild(directory,kind,source){
  assert(['target','producer-time'].includes(kind));
  const dir=fixtureOutputDirectory(directory);
  const target=kind==='target';
  const write=(name,data)=>fs.writeFileSync(path.join(dir,name),data,{flag:'wx'});
  const cpp=path.join(dir,kind+'.cpp'),exe=path.join(dir,kind+'.exe');
  const result=path.join(dir,'RESULT.json');
  const {vc,env}=monitorWorkspaceMsvc(dir);
  const objects=target?['target.obj','monitor_lossless_window_selftest.obj']:['producer-time.obj'];
  for(const name of [...objects,kind+'.exe','RESULT.json','linked-artifacts.json','compile.json','compile.log',target?'run.log':'RUN.log']){
    assert(!fs.lstatSync(path.join(dir,name),{throwIfNoEntry:false}),'Monitor build requires fresh output: '+name);
  }
  write(kind+'.cpp',source);
  const args=['/nologo','/std:c++20','/utf-8','/EHsc','/MT','/O2',
    ...(target?['/DUNICODE','/D_UNICODE','/DYMCC_LOSSLESS_WINDOW_LIBRARY',
      '/I'+path.join(repo,'native'),'/I'+path.join(repo,'tools')]:[]),
    cpp,...(target?[path.join(repo,'tools/monitor_lossless_window_selftest.cpp')]:[]),
    '/Fo'+dir.replaceAll('\\','/')+'/', '/Fe'+exe,...(target?['user32.lib','/link','/STACK:4194304']:[])];
  const options={cwd:dir,env,encoding:'utf8',windowsHide:true,maxBuffer:3e6};
  const timeout=target?90000:45000;
  const compilerSha256=hash(vc),sourceSha256=hash(cpp);
  const start=performance.now();
  const build=spawnSync(vc,args,{...options,timeout});
  const diagnostics=(build.stdout||'')+(build.stderr||'');
  write('compile.log',diagnostics);
  write('compile.json',JSON.stringify({vc,args,compilerSha256,sourceSha256,timeout,exitCode:build.status,
    signal:build.signal,error:build.error?.message??null})+'\n');
  assert.ifError(build.error);
  assert.equal(build.status,0,diagnostics);
  assert.equal(hash(cpp),sourceSha256,'Monitor build source changed');
  assert.equal(hash(vc),compilerSha256,'Monitor compiler changed');
  const linked=pinMonitorBuild(dir,kind);
  const removed=linked.releaseObject();
  const remaining=target?10000:Math.floor(timeout-(performance.now()-start));
  assert(remaining>0,'Producer time compile and run budget exhausted');
  const run=spawnSync(exe,[result],{...options,timeout:remaining});
  write(target?'run.log':'RUN.log',(target?'':diagnostics)+(run.stdout||'')+(run.stderr||''));
  assert.ifError(run.error);
  return {run,removed,finish:()=>linked.retire(process.env.YMCC_MONITOR_KEEP_EXE==='1').executable};
}
