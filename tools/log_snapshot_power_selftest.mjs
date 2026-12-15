// Storage adapter for the existing synthetic log_snapshot_power.cpp check.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {createFixtureCaseScratch,hash,repo} from './boot_modes_fixture/harness.mjs';
import {resolveHwinfoInput,withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
import {monitorWorkspaceMsvc} from './fixtures/monitor_workspace_msvc.mjs';
import {verifyBootProjection} from './fixtures/log_snapshot_boot.mjs';
import {pinLogSnapshotBuild} from './fixtures/baseline_build_storage.mjs';

const args=process.argv.slice(2);
const boot=args.includes('--boot-evidence');
if(boot)args.splice(args.indexOf('--boot-evidence'),1);
assert(!args.length||(args.length===2&&args[0]==='--out-dir'&&args[1]&&!args[1].startsWith('--')),'Use [--boot-evidence] [--out-dir <empty Sim directory>]');
const source=path.join(repo,'tools/fixtures/log_snapshot_power.cpp');
const selected=['tools/log_snapshot_power_selftest.mjs','tools/fixtures/log_snapshot_power.cpp',
  'tools/fixtures/hwinfo_fixture_output.mjs','tools/fixtures/monitor_workspace_msvc.mjs',
  'tools/boot_modes_fixture/harness.mjs','tools/fixtures/baseline_build_storage.mjs','native/steam_log_export.h','native/log_export_evidence.h',
  'native/log_ai_index.h','deps/json/json.hpp','tools/fixtures/log_snapshot_boot.mjs'];
if(boot)selected.push('tools/log_diagnostics_ui_selftest.mjs','tools/boot_modes_fixture/runtimePorts.ts',
  'src/views/SettingsView.vue','src/bridge/bootModes.ts','src/bridge/bootModeModel.ts','package.json');
const pins=()=>Object.fromEntries(selected.map(file=>[file,hash(resolveHwinfoInput(path.join(repo,file)))]));
const explicit=args[1];
const result=withHwinfoFixtureOutput(explicit,'log-snapshot',out=>{
  assert.equal(fs.readdirSync(out).length,0,'Log snapshot output must be empty');
  const scratch=createFixtureCaseScratch(out),work=scratch.root;
  const publish=(name,value)=>{
    if(!explicit)return;
    const bytes=JSON.stringify(value)+'\n';
    assert(Buffer.byteLength(bytes)<=1024*1024,'Log snapshot receipt exceeds 1 MiB');
    fs.writeFileSync(path.join(out,name),bytes,{flag:'wx'});
  };
  const binding={status:'INCOMPLETE',scope:'synthetic log snapshot and index only',steps:[]};
  let report,cross;
  try{
    const {vc,env}=monitorWorkspaceMsvc(work);
    const run=(stage,program,argv,timeout,input)=>{
      const child=spawnSync(program,argv,{env,cwd:work,windowsHide:true,timeout,input,encoding:'utf8',maxBuffer:1024*1024});
      binding.steps.push({stage,exitCode:child.status,signal:child.signal,timeout,error:child.error?.message??null});
      assert.ifError(child.error);
      assert.equal(child.status,0,stage+': '+(child.stdout+child.stderr).slice(-4096));
      return child.stdout;
    };
    binding.sources=pins();
    let requests;
    if(boot){
      binding.scope='synthetic log snapshot, index and boot export';
      const collector=path.join(repo,'tools/fixtures/log_snapshot_boot.mjs');
      requests=JSON.parse(run('boot-export',process.execPath,[collector,'--collect'],20000));
      assert(Array.isArray(requests)&&requests.length===16);
    }
    binding.compiler=hash(vc);
    const exe=path.join(work,'check.exe'),obj=path.join(work,'check.obj');
    run('compile',vc,['/nologo','/std:c++20','/utf-8','/EHsc','/MT','/O1','/DUNICODE','/D_UNICODE',
      '/I'+path.join(repo,'native'),'/I'+path.join(repo,'deps/json'),source,'/Fo'+obj,'/Fe'+exe,'advapi32.lib'],90000);
    const build=pinLogSnapshotBuild(work);
    const [removed]=build.releaseObject();
    binding.artifacts=[{name:path.basename(obj),bytes:removed.bytes,sha256:removed.sha256},
      {name:path.basename(exe),bytes:fs.statSync(exe).size,sha256:build.executableSha256}];
    binding.objectRemovedBeforeExecution=!fs.existsSync(obj);
    assert(binding.objectRemovedBeforeExecution);
    const raw=run('fixture',exe,[path.join(work,'private-files')],15000);
    report=JSON.parse(raw);
    assert.deepEqual(report,{passed:true,checks:33,indexChecks:6});
    if(boot){
      const payload=requests.map(row=>JSON.stringify(row)).join('\n')+'\n';
      const output=run('boot-projection',exe,['--boot-evidence-stdin'],15000,payload);
      cross=verifyBootProjection(requests,output);
    }
    assert.deepEqual(pins(),binding.sources,'Log snapshot source changed');
    assert.equal(hash(vc),binding.compiler);
    build.retire(false);
  }catch(error){
    binding.error=String(error.message).slice(-4096);
    throw error;
  }finally{
    scratch.remove();
    assert(!fs.existsSync(work));
    binding.scratchRemoved=true;
    if(binding.error)publish('failure.json',{...binding,status:'FAIL'});
  }
  if(boot)publish('cross-boot-evidence.json',cross);
  publish('binding.json',{...binding,status:'PASS'});
  publish('result.json',report);
  return boot?{...report,bootExports:cross.passed}:report;
},{logCleanup:()=>{}});
console.log(JSON.stringify(result));
