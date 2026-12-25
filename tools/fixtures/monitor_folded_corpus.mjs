import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {trackChild} from './monitor_native_publication.mjs';
import {resolveHwinfoInput,withHwinfoFixtureOutput,retireMonitorScratch,withFinalCheck,monitorReportJson} from './hwinfo_fixture_output.mjs';
import {createFixtureCaseScratch} from '../boot_modes_fixture/harness.mjs';
import {monitorWorkspaceMsvc} from './monitor_workspace_msvc.mjs';

export function adaptCurrentGpuCases(harness){
 const change=(old,next)=>{
  assert.equal(harness.split(old).length,2,'Expected one current adapter for '+old);
  harness=harness.replace(old,()=>next);
 };
 change('all(moved)==expected&&r.best()->power==99',
  'all(moved)==expected&&all(moveAssigned)==expected&&r.at(0).power==99&&r.best()->sensorIndex==2&&r.best()->power==50');
 change('h2.useGpu(s.select(h2.gpuReadings,true));',String.raw`
  h2.useGpu(s.select(h2.gpuReadings,false));
  check("stale integrated data cannot replace a missing discrete GPU",s.pinned()&&!h2.gpuSelectedPresent);
  const auto fallback=s.select(h2.gpuReadings,true);
  check("fresh integrated fallback keeps discrete selection",s.pinned()&&fallback&&fallback->sensorIndex==1&&fallback->power==7);
  h2.useGpu(fallback);cases["fresh-integrated"]=top(h2);
  const auto returned=s.select(h.gpuReadings,true);
  check("discrete GPU resumes when it returns",returned&&returned->key.same(id));
  auto absent=buffer({{"GPU Power","W",9,3}});NativeMonitorHw h3;assert(parse(absent,h3));
  h2.useGpu(s.select(h3.gpuReadings,true));`);
 return harness;
}

export function runFoldedCorpus(explicit,kind,body){
const child=trackChild();
 return withHwinfoFixtureOutput(explicit,kind,(owner,_env,measure)=>{
  const scratch=createFixtureCaseScratch(owner);
  return withFinalCheck(()=>{
   const task=scratch.root.replaceAll('\\','/');
   const {vc,env}=monitorWorkspaceMsvc(task);
   const invoke=(exe,args,cwd=task)=>{
    const r=child.run(exe,args,{cwd,env,windowsHide:true,timeout:60000,maxBuffer:8*1024*1024,encoding:'utf8'});
    assert.ifError(r.error);
    assert.equal(r.status,0,(r.stdout+r.stderr).split('\n').filter(line=>/error |FAIL|assertion/i.test(line)).join('\n').slice(0,1500)||(r.stdout+r.stderr).slice(-1000));
    return r.stdout;
   };
   const generated=invoke(process.execPath,['tools/monitor_memory_publication_selftest.mjs','--emit-source'],process.cwd());
   const rows=resolveHwinfoInput('tools/fixtures/monitor_label_rows_20261016.json');
   const build=(file,cpp,flags)=>invoke(vc,['/nologo','/std:c++20','/utf-8','/EHsc','/I'+path.resolve('native'),...flags,cpp,'/Fo'+file+'.obj','/Fe'+file+'.exe']);
   const run=(file,cpp,raw,{corpusMode=true,optimize=true}={})=>{
    const sink='std::ofstream(argv[1])<<result.dump(2);';
    assert.equal(cpp.split(sink).length,2);
    fs.writeFileSync(file+'.cpp',cpp.replace(sink,'std::cout<<result.dump()<<"\\n";'),{flag:'wx'});
    build(file,file+'.cpp',optimize?['/W4','/O2']:['/W4']);
    const output=invoke(file+'.exe',['-',rows,...(corpusMode?[task+'/CORPUS.json']:[]),...(raw?[raw]:[])]);
    const lines=output.split(/\r?\n/).filter(line=>line.startsWith('{'));
    assert.equal(lines.length,1);
    const data=JSON.parse(lines[0]);
    assert(data.ok);
    if(!corpusMode)return data;
    const corpus=JSON.parse(fs.readFileSync(task+'/CORPUS.json'));
    assert.equal(Object.keys(data.corpusCases).length,corpus.names.length*corpus.units.length*4);
    return data;
   };
   const bytes=cpp=>{
    const file=task+'/bytes';
    build(file,cpp,['/MT','/O2']);
    return invoke(file+'.exe',[]);
   };
   const save=(file,report)=>{
    const content=monitorReportJson(report);
    if(explicit){
     assert(/^(native\/)?[a-zA-Z0-9-]+\.json$/.test(file));
     const output=path.join(owner,file);
     if(file.startsWith('native/'))fs.mkdirSync(path.dirname(output),{recursive:true});
     fs.writeFileSync(output,content,{flag:'wx'});
    }
   };
   return body({task,out:task,generated,run,bytes,save});
  },()=>{if(!child.pending())retireMonitorScratch(scratch,measure);});
 },{retainScratch:child.pending});
}
