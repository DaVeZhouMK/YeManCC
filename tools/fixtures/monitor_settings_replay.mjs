import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {displayOwnerDirectory} from '../boot_modes_fixture/harness.mjs';
import {resolveHwinfoInput,withHwinfoFixtureOutput} from './hwinfo_fixture_output.mjs';
import {monitorWorkspaceMsvc} from './monitor_workspace_msvc.mjs';

const limit=1024*1024;
export const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
export const manager='native/monitor_hwinfo_manager.h';

export function readSettingsResult(file){
  const resolved=resolveHwinfoInput(file);
  assert(fs.statSync(resolved).size<=limit,'Settings receipt exceeds 1 MiB');
  const bytes=fs.readFileSync(resolved);
  assert(bytes.length<=limit,'Settings receipt exceeds 1 MiB');
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}

// Share only the compiler and receipt handling. Each caller selects its
// original native entry, arguments, timeout and success checks.
export function replaySettings({name,explicit,inputs,source,execute,allocation=false}){
  const files=allocation?['ALLOCATION-RESULT.json','RESULT.json']:['RESULT.json'];
  function replay(evidence){
    const owner=evidence&&fs.lstatSync(evidence,{bigint:true});
    if(evidence)for(const file of [...files,'FAILURE.json']){
      assert(!fs.lstatSync(path.join(evidence,file),{throwIfNoEntry:false}),'Settings receipt already exists: '+file);
    }
    function publish(file,payload){
      const current=fs.lstatSync(displayOwnerDirectory(evidence),{bigint:true});
      assert(current.dev===owner.dev&&current.ino===owner.ino&&current.birthtimeNs===owner.birthtimeNs,
        'Refusing to publish into replaced settings output');
      assert(Buffer.byteLength(payload)<=limit,'Settings receipt exceeds 1 MiB');
      fs.writeFileSync(path.join(evidence,file),payload,{flag:'wx'});
    }
    function compileAndRun(out){
      const {vc,env}=monitorWorkspaceMsvc(out);
      const paths=[manager,'deps/json/json.hpp',process.argv[1],import.meta.filename,
        'native/monitor_hwinfo_sensor_policy.h','native/monitor_hwinfo_sensor_journal.h',
        'native/monitor_hwinfo_transaction.h','native/monitor_hwinfo_config_commit.h','native/monitor_hwinfo_config.h',
        'tools/fixtures/hwinfo_fixture_output.mjs','tools/fixtures/monitor_workspace_msvc.mjs',
        'tools/boot_modes_fixture/harness.mjs',...inputs];
      const snapshot=()=>Object.fromEntries(paths.map(f=>[f,digest(fs.readFileSync(resolveHwinfoInput(f)))]));
      const pins=snapshot();
      const cpp=source?path.join(out,'fixture.cpp'):resolveHwinfoInput('tools/monitor_hwinfo_settings_selftest.cpp');
      if(source)fs.writeFileSync(cpp,source(),{flag:'wx'});
      const cppSha256=digest(fs.readFileSync(cpp));
      const exe=path.join(out,'fixture.exe'),obj=path.join(out,'fixture.obj');
      function invoke(file,args,timeout){
        const child=spawnSync(file,args,{cwd:out,env,timeout,windowsHide:true,encoding:'utf8',maxBuffer:4e6});
        assert.ifError(child.error);
        assert.equal(child.status,0,((child.stdout??'')+(child.stderr??'')).slice(-4096)||'Settings fixture failed');
        return child.stdout;
      }
      invoke(vc,['/nologo','/std:c++20','/utf-8','/EHsc','/MT',...(source?['/O2']:[]),'/DUNICODE','/D_UNICODE',
        '/I'+path.resolve('native'),'/I'+path.resolve('tools'),'/I'+path.resolve('deps/json'),
        cpp,'/Fo'+obj,'/Fe'+exe,'/link','advapi32.lib','shell32.lib','ole32.lib'],60000);
      const executableSha256=digest(fs.readFileSync(resolveHwinfoInput(exe)));
      const objectBytes=fs.statSync(resolveHwinfoInput(obj)).size;
      const receipt=execute(out,(args,timeout)=>invoke(exe,args,timeout));
      assert.deepEqual(snapshot(),pins,'Settings inputs changed during replay');
      assert.equal(digest(fs.readFileSync(resolveHwinfoInput(cpp))),cppSha256);
      assert.equal(digest(fs.readFileSync(resolveHwinfoInput(exe))),executableSha256);
      return {...receipt,sourceSha256:pins[manager],build:{pins,cppSha256,executableSha256,objectBytes}};
    }
    try{
      const result=withHwinfoFixtureOutput(undefined,name,compileAndRun);
      if(evidence){
        const {allocationResult,...summary}=result;
        if(allocation)publish(files[0],JSON.stringify(allocationResult)+'\n');
        publish('RESULT.json',JSON.stringify(summary)+'\n');
      }
      return result;
    }catch(error){
      if(evidence)try{
        publish('FAILURE.json',JSON.stringify({ok:false,name,reason:String(error.message).slice(-4096)})+'\n');
      }catch(writeError){
        throw new AggregateError([error,writeError],'Settings replay and failure reporting failed',{cause:error});
      }
      throw error;
    }
  }
  if(!explicit)return replay(null);
  return withHwinfoFixtureOutput(explicit,name,replay);
}
