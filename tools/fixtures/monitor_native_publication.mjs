import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {resolveHwinfoBaseline,resolveHwinfoInput,withHwinfoFixtureOutput} from './hwinfo_fixture_output.mjs';
import {monitorWorkspaceMsvc} from './monitor_workspace_msvc.mjs';
import {createFixtureCaseScratch} from '../boot_modes_fixture/harness.mjs';
import {calibrationFixtureChildEnvironment, calibrationToolchainPreamble} from './hc_reviewed_calibration/toolchain.mjs';

export function publicationParts(source, {includeReader = false} = {}) {
  function slice(start, end) {
    const i = source.indexOf(start), j = source.indexOf(end, i);
    assert(i >= 0 && j > i, 'Missing native monitor boundary: ' + start + ' ... ' + end);
    return source.slice(i, j);
  }
  return {
    structure: slice('struct NativeMonitorHw {', '\n};') + '\n};',
    parser: slice('static bool monitorParseHWiNFOView(', includeReader
      ? '// Remains the sole CPU sampling entry' : 'static bool monitorReadHWiNFO('),
    publisher: slice('static std::string nativeMonitorTopPayloadText(', '\n}') + '\n}',
    clock: includeReader ? slice('static ULONGLONG sgNowFileTime()', '\n// HC MainWindow:889-891') : '',
  };
}

// The synthetic packet has 32 sensor groups and fixed UTF-8 name/unit slots.
function recordedInput(file){
  const limit=1024*1024;
  assert(fs.statSync(file).size<=limit,'Archived monitor input exceeds 1 MiB');
  const bytes=fs.readFileSync(file);
  assert(bytes.length<=limit,'Archived monitor input exceeds 1 MiB');
  const sample=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  assert(sample.available!==false&&Array.isArray(sample.rows)&&sample.rows.length>0&&sample.rows.length<=4096,
    'Archived monitor rows unavailable or out of bounds');
  const text=(value,capacity)=>typeof value==='string'&&!value.includes('\0')&&Buffer.byteLength(value)<capacity;
  const rows=sample.rows.map(({name,unit,value,sensorIndex})=>{
    assert(text(name,256)&&text(unit,16)&&Number.isSafeInteger(sensorIndex)&&sensorIndex>=0&&sensorIndex<32&&
      (value===null||Number.isFinite(value)),'Archived monitor row invalid');
    return {name,unit,value,sensorIndex};
  });
  return {bytes,rows};
}

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const reportLimit=1024*1024;

// Compare the actual generated translation unit to the three product regions.
// The publisher ends at its own closing brace, before subsequent worker helpers.
function equivalencePrefix(generated,main){
  const marker='struct Row{';
  assert.equal(generated.split(marker).length,2,'Expected one row harness boundary');
  const prefix=generated.slice(0,generated.indexOf(marker));
  const {structure,parser,publisher}=publicationParts(main);
  const start=prefix.indexOf('struct NativeMonitorHw {');
  assert(start>=0&&prefix.slice(start)===structure+'\n'+parser+'\n'+publisher+'\n\n',
    'Generated structure, parser or publisher differs from main');
  return {prefix,sourceRegions:{
    structure:sha(structure.slice(0,-3).trim()),parser:sha(parser.trim()),publisher:sha(publisher.trim()),
  }};
}

export function runPublicationEquivalence(variable,tag,test){
  return runPublicationParser({
    variable,name:tag.toLowerCase()+'-equivalence',equivalence:true,
    receipt:tag+'-DATA-EQUIVALENCE-RESULT.json',logFile:tag+'-DATA-EQUIVALENCE.log',
    buildSource:({prefix})=>prefix+test,
    verify(result){
      assert.equal(result.ok,true);
      assert.equal(result.hardwareRead,false);
      assert(result.checks>0&&result.checks===result.cases.length);
      return {ok:true,checks:result.checks,groups:Object.keys(result.packets).length};
    },
  });
}

// Generate from this checkout for every replay. No previous build is reused.
export function runPublicationParser({variable,name,receipt,buildSource,verify,report,logFile,baseline,recordedRows=false,equivalence=false,optimizedCopy=false,combinedBudget=false}){
  assert(/^[a-z][a-z0-9-]*$/.test(name),'Invalid parser name');
  const binding=name+'-binding.json';
  const outputs=[receipt,binding,report,logFile].filter(Boolean);
  assert(receipt&&outputs.every(f=>/^[a-z0-9_-]+\.(?:json|log)$/i.test(f))&&
    new Set(outputs.map(f=>f.toLowerCase())).size===outputs.length,'Invalid or duplicate parser report');
  const explicit=variable===null?undefined:process.env[variable];
  const root=process.cwd();
  // Reject malformed external rows before acquiring a writer or creating scratch.
  // The input is re-pinned below, after admission, before compiling the parser.
  const provided=recordedRows?process.env.YMCC_MONITOR_MACHINE_ROWS:undefined;
  const external=provided===undefined?null:resolveHwinfoInput(provided);
  const validated=external?recordedInput(external):null;
  const child=trackChild();
  const summary=withHwinfoFixtureOutput(explicit,name,out=>{
    const publish=(file,bytes)=>{
      assert(Buffer.byteLength(bytes)<=reportLimit,'Parser output exceeds 1 MiB: '+file);
      fs.writeFileSync(path.join(out,file),bytes,{flag:'wx'});
    };
    for(const file of outputs){
      assert(!fs.lstatSync(path.join(out,file),{throwIfNoEntry:false}),'Report already exists: '+file);
    }
    const rows=path.join(out,'LIVE-HWINFO-LABELS.json');
    const selectedRows=external??(recordedRows&&explicit&&fs.existsSync(rows)?rows:null);
    const archive=selectedRows===null?null:resolveHwinfoInput(selectedRows);
    const sample=validated??(archive?recordedInput(archive):null);
    const prior=baseline?resolveHwinfoInput(baseline):null;
    const generator='tools/monitor_memory_publication_selftest.mjs';
    const product=['native/main.cpp','native/monitor_filesystem_rates.h','native/monitor_gpu_selection.h'];
    const inputs=[...product,generator,process.argv[1],import.meta.filename,
      'tools/fixtures/hwinfo_fixture_output.mjs','tools/fixtures/monitor_workspace_msvc.mjs',
      'tools/boot_modes_fixture/harness.mjs',prior,archive].filter(Boolean);
    const snapshot=()=>Object.fromEntries(inputs.map(file=>[file,sha(fs.readFileSync(resolveHwinfoInput(file)))]));
    const pins=snapshot();
    if(archive)assert.equal(pins[archive],sha(sample.bytes),'Archived input changed during admission');
    const scratch=explicit?createFixtureCaseScratch(out):null;
    const work=scratch?.root??out;
    let log='',raw,published=false,failure;
    try{
      const {vc,env}=monitorWorkspaceMsvc(work);
      const invoke=(file,args,timeout,cwd=work)=>child.run(file,args,{
        cwd,env,timeout,windowsHide:true,encoding:'utf8',maxBuffer:3e6,
      });
      const gen=invoke(process.execPath,[generator,'--emit-source'],30000,root);
      log=gen.stderr??'';
      assert.ifError(gen.error);
      assert.equal(gen.status,0,gen.stderr);
      const generated=gen.stdout,entry='int main(int argc,char**argv)';
      assert.equal(generated.split(entry).length,2,'Expected a unique memory publication main');
      const main=fs.readFileSync('native/main.cpp','utf8');
      assert.equal(sha(main),pins['native/main.cpp']);
      const {prefix,sourceRegions}=equivalence?equivalencePrefix(generated,main):{prefix:generated.slice(0,generated.indexOf(entry))};
      const source=buildSource({generated,prefix,main,prior});
      const cpp=path.join(work,name+'.cpp'),exe=path.join(work,name+'.exe'),obj=path.join(work,name+'.obj');
      fs.writeFileSync(cpp,source,{flag:'wx'});
      const deadline=performance.now()+45000;
      const flags=optimizedCopy?['/MT','/O2','/DUNICODE','/D_UNICODE']:equivalence?['/MT','/O2']:['/W4'];
      const compile=invoke(vc,['/nologo','/std:c++20','/utf-8','/EHsc',...flags,
        '/I'+path.join(root,'native'),'/I'+path.join(root,'deps/json'),cpp,'/Fo'+obj,'/Fe'+exe],equivalence||combinedBudget||optimizedCopy?45000:60000);
      log+=(compile.stdout??'')+(compile.stderr??'');
      assert.ifError(compile.error);
      assert.equal(compile.status,0,log.slice(-3500));
      const target=path.join(work,receipt);
      const args=[target];
      if(sample){
        const local=path.join(work,'recorded-rows.json');
        fs.writeFileSync(local,JSON.stringify({rows:sample.rows}),{flag:'wx'});
        args.push(local);
      }
      const remaining=equivalence?Math.floor(deadline-performance.now()):combinedBudget?Math.min(15000,Math.floor(deadline-performance.now())):15000;
      assert(remaining>0,'Native parser compile/run budget exhausted');
      const run=invoke(exe,args,remaining);
      const output=(run.stdout??'')+(run.stderr??'');
      log+=output;
      if(fs.existsSync(target)){
        assert(fs.statSync(resolveHwinfoInput(target)).size<=reportLimit,'Parser receipt exceeds 1 MiB');
        raw=fs.readFileSync(target);
        assert(raw.length<=reportLimit,'Parser receipt exceeds 1 MiB');
      }
      assert.ifError(run.error);
      assert.equal(run.status,0,output.slice(-2500)||'Native parser exited without a success receipt');
      assert(raw,'Missing native parser receipt');
      const result=JSON.parse(raw);
      const verified=verify(result,sample?.rows.length??0);
      assert.deepEqual(snapshot(),pins,'Monitor inputs changed during execution');
      assert.equal(sha(fs.readFileSync(cpp)),sha(source),'Generated parser changed');
      if(explicit){
        const content=equivalence?JSON.stringify({...result,sourceRegions,
          sourceSha256:Object.fromEntries(product.map(file=>[file,pins[file]]))},null,2)+'\n':raw;
        publish(receipt,content);
        published=true;
        publish(binding,JSON.stringify({pins,sourceSha256:sha(source),receiptSha256:sha(content),
          executableSha256:sha(fs.readFileSync(exe)),objectBytes:fs.statSync(obj).size})+'\n');
        if(report)publish(report,JSON.stringify(verified)+'\n');
      }
      return verified;
    }catch(error){
      failure=error;
      log+='\n'+error.message+'\n';
      throw error;
    }finally{
      const errors=[];
      if(explicit&&raw&&!published)try{publish(receipt,raw);}catch(error){errors.push(error);}
      if(explicit&&logFile)try{
        const bytes=Buffer.from(log);
        const marker=Buffer.from('[log truncated: retaining last bytes]\n');
        publish(logFile,bytes.length>reportLimit?Buffer.concat([marker,bytes.subarray(marker.length-reportLimit)]):bytes);
      }catch(error){errors.push(error);}
      try{if(!child.pending())scratch?.remove();}catch(error){errors.push(error);}
      if(errors.length)throw new AggregateError(failure?[failure,...errors]:errors,
        (failure?failure.message+'; ':'')+'Parser evidence or cleanup failed',{cause:failure??errors[0]});
    }
  },{retainScratch:child.pending});
  console.log(JSON.stringify(summary));
  return summary;
}

// Explicit output keeps the existing generate-only interface. --replay owns
// the whole directory, including compiler scratch and the consumer receipt.
export function publishFixture({variable, name, stem, executable, receipt, consumer, cpp, pin, live = false}) {
  const replay = process.argv.length === 3 && process.argv[2] === '--replay';
  const requested = process.env[variable];
  if (replay ? requested || live : process.argv.length !== 2 || !requested) {
    throw Error('Use --replay without output/live flags, or set ' + variable + ' to an empty workspace directory');
  }
  let childTerminal=true;
  return withHwinfoFixtureOutput(requested, name, (out, inherited) => {
    assert.equal(fs.readdirSync(out).length, 0, 'Native monitor fixture requires an empty output directory');
    const write = (file, body) => fs.writeFileSync(path.join(out, file), body, {flag:'wx'});
    write(stem + '.cpp', cpp);
    if (pin) write(pin.file, JSON.stringify(pin.data, null, 2));
    if (replay) {
      const {vc,env:compilerEnv}=monitorWorkspaceMsvc(out);
      const env=calibrationFixtureChildEnvironment(out,inherited);
      for (const key of Object.keys(env)) {
        if (/^(NODE_OPTIONS|NODE_PATH|NODE_V8_COVERAGE|NODE_COMPILE_CACHE|NODE_REDIRECT_WARNINGS|YMCC_MONITOR_CPU_BASELINE)$/i.test(key) ||
            key.toUpperCase()===variable.replace(/_OUT$/,'_INPUT')) delete env[key];
      }
      env.NODE_DISABLE_COMPILE_CACHE='1';
      // The parent owns scratch and the writer lock. HUD consumers only
      // need the pinned native input, never a second writer or a disk report.
      if (name==='gpu'||name==='voltage') {
        delete env[variable];
        env[variable.replace(/_OUT$/,'_INPUT')]=path.join(out,receipt);
      } else env[variable]=out;
      const run=(program,args,cwd,env,timeout)=>{
        childTerminal=false;
        const child=spawnSync(program,args,{cwd,env,timeout,windowsHide:true,stdio:'inherit'});
        childTerminal=Number.isInteger(child.status)&&!child.signal&&!child.error;
        if(child.error)throw child.error;
        assert(childTerminal,name+' replay child termination unconfirmed');
        assert.equal(child.status,0,name+' replay failed: '+args.join(' '));
      };
      const deadline=performance.now()+60000;
      run(vc,['/nologo','/std:c++20','/utf-8','/EHsc','/W4','/DUNICODE','/D_UNICODE',
        stem+'.cpp','/Fo'+stem+'.obj','/Fe'+executable+'.exe'],out,compilerEnv,60000);
      const remaining=Math.floor(deadline-performance.now());
      assert(remaining>0,'Native monitor replay budget exhausted');
      run(path.join(out,executable+'.exe'),[receipt],out,compilerEnv,remaining);
      run(process.execPath,['tools/'+consumer],process.cwd(),env,60000);
      return;
    }
    const vcvars = 'C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';
    const preamble = calibrationToolchainPreamble(vcvars, {boundInheritedPath:true});
    const batch = 'build-' + name + '-test.cmd';
    const command = [
      '@echo off', 'setlocal DisableDelayedExpansion', 'cd /d "%~dp0" || exit /b 1',
      'set "TEMP=%CD%"', 'set "TMP=%CD%"', 'set "TMPDIR=%CD%"', 'set "VSCMD_SKIP_SENDTELEMETRY=1"',
      'set "CL="', 'set "_CL_="', 'set "LINK="', 'set "_LINK_="',
      ...[receipt, executable + '.exe', stem + '.obj'].map(f => 'if exist "' + f + '" exit /b 1'),
      preamble,
      'cl /nologo /std:c++20 /utf-8 /EHsc /W4 /DUNICODE /D_UNICODE "' + stem + '.cpp" /Fo"' + stem + '.obj" /Fe"' + executable + '.exe"',
      'if errorlevel 1 exit /b 1',
      '".\\' + executable + '.exe" "' + receipt + '"' + (live ? ' --live' : ''),
      'exit /b %errorlevel%', '',
    ].join('\r\n');
    write(batch, command);
    console.log(path.join(out, batch));
  },{retainScratch:()=>!childTerminal});
}

// Reuse the production publisher and the original frozen comparison harness.
// Both compiler and executable draw from the original single 60 second budget.
export function runTopPayload(kind,baselineHash,script){
  const projected=process.argv.length===3&&process.argv[2]==='--current-schema';
  assert(projected||process.argv.length===2,'Only --current-schema is supported');
  assert(['node_reuse','field_lookup','payload_core_move'].includes(kind));
  const source=path.resolve(process.env.YMCC_TOP_PAYLOAD_SOURCE||process.cwd()).replaceAll('\\','/');
  const baseline=resolveHwinfoBaseline(process.env.YMCC_TOP_PAYLOAD_BEFORE||
    path.join(import.meta.dirname,'monitor_top_'+kind+'_before_20261017.inc'),baselineHash);
  const fixture=resolveHwinfoInput(path.join(import.meta.dirname,'..','monitor_top_'+
    (kind==='payload_core_move'?kind:'node_reuse')+'_selftest.cpp'));
  const main=resolveHwinfoInput(path.join(source,'native/main.cpp'));
  const read=file=>fs.readFileSync(file,'utf8').replaceAll('\r\n','\n');
  const current=read(main),old=read(baseline),template=read(fixture);
  const {structure,publisher}=publicationParts(current);
  const start=current.indexOf('static void nativeMonitorLoop() {');
  const end=current.indexOf('static bool nativeMonitorSetMode(',start);
  assert(start>=0&&end>start);
  const worker=current.slice(start,end);
  assert.match(worker,/cpuUsageValid,\s*static_cast<long long>\(nowEpochMs\),\s*&coreUsage\s*[,)]/,
    'ordinary collector transfers its exact local array');
  const headers=['monitor_hw_text','monitor_voltage','monitor_memory_network','monitor_presented_target','monitor_game_rates']
    .map(name=>'#include "__ROOT__/native/'+name+'.h"').join('\n');
  const unit=template.replace('__STRUCTURE__',()=>headers+'\n'+structure)
    .replace('__BEFORE__',()=>old).replace('__AFTER__',()=>publisher).replaceAll('__ROOT__',()=>source);
  const includes=[...unit.matchAll(/^#include "([^"]+)"/gm)].map(m=>resolveHwinfoInput(m[1]));
  const snapshot=()=>Object.fromEntries([main,baseline,fixture,script,import.meta.filename,...includes]
    .map(file=>[file,sha(fs.readFileSync(file))]));
  const inputs=snapshot();
  assert.equal(inputs[baseline],baselineHash);
  assert(current===read(main)&&old===read(baseline)&&template===read(fixture));
  const explicit=process.env.YMCC_TOP_PAYLOAD_OUT;
  const child=trackChild();
  const result=withHwinfoFixtureOutput(explicit,'top-payload',out=>{
    for(const name of ['RESULT.json','SOURCE-PINS.json']){
      assert(!fs.lstatSync(path.join(out,name),{throwIfNoEntry:false}),'Report already exists: '+name);
    }
    const scratch=explicit?createFixtureCaseScratch(out):null;
    const cwd=scratch?.root??out;
    try{
      const {vc,env}=monitorWorkspaceMsvc(cwd);
      const stem=path.join(cwd,'top-payload'),exe=stem+'.exe',receipt=path.join(cwd,'RESULT.json');
      fs.writeFileSync(stem+'.cpp',unit,{flag:'wx'});
      const deadline=performance.now()+60000;
      function invoke(command,args){
        const timeout=Math.floor(deadline-performance.now());
        assert(timeout>0,'Top payload budget exhausted');
        const run=child.run(command,args,{windowsHide:true,cwd,env,encoding:'utf8',timeout,maxBuffer:3e6});
        assert.ifError(run.error);
        assert.equal(run.status,0,((run.stdout||'')+(run.stderr||'')).slice(0,3500));
      }
      invoke(vc,['/nologo','/std:c++20','/utf-8','/EHsc','/MT','/O2',...(projected?['/DYMCC_CURRENT_SCHEMA']:[]),'/I'+path.join(source,'native'),
        stem+'.cpp','/Fo'+stem+'.obj','/Fe'+exe]);
      invoke(exe,[receipt]);
      assert.deepEqual(snapshot(),inputs,'Top publisher inputs changed');
      assert(fs.statSync(resolveHwinfoInput(receipt)).size<=reportLimit);
      const raw=fs.readFileSync(receipt),value=JSON.parse(raw);
      assert.equal(value.ok,true);
      if(explicit){
        const pins=JSON.stringify({source,projected,before:sha(old),after:sha(publisher),structure:sha(structure),
          worker:sha(worker),test:inputs[script],fixture:inputs[fixture],inputs,unit:sha(unit),receipt:sha(raw)},null,2);
        assert(Buffer.byteLength(pins)<=reportLimit);
        fs.writeFileSync(path.join(out,'SOURCE-PINS.json'),pins,{flag:'wx'});
        fs.writeFileSync(path.join(out,'RESULT.json'),raw,{flag:'wx'});
      }
      return value;
    }finally{if(!child.pending())scratch?.remove();}
  },{retainScratch:child.pending});
  console.log(JSON.stringify(result,null,2));
}

// A timeout or missing exit status is not a receipt. Keep the scratch and
// never read a potentially live child's output as a completed result.
export function trackChild(){
  let pending=false;
  return {pending:()=>pending,run(...args){
    assert(!pending,'Previous monitor child still unconfirmed');
    pending=true;
    const result=spawnSync(...args);
    pending=!Number.isInteger(result.status)||!!result.signal||!!result.error;
    if(pending)throw result.error??Error('Monitor child termination unconfirmed');
    return result;
  }};
}
