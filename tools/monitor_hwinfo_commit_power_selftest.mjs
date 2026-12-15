// Actual HWiNFO commit-point source and isolated OS/registry ports.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';

const args=process.argv.slice(2);
const options=new Map();
for(let i=0;i<args.length;i+=2){
  assert(['--out','--sdk-root','--baseline-dir'].includes(args[i])&&args[i+1]&&!options.has(args[i]));
  options.set(args[i],path.resolve(args[i+1]));
}
const out=options.get('--out'),sdk=options.get('--sdk-root');
assert(out&&sdk,'Pass --out and --sdk-root explicitly');
const baseline=options.get('--baseline-dir');
const sha=data=>createHash('sha256').update(data).digest('hex');
const manager=fs.readFileSync(baseline?path.join(baseline,'before-manager.h'):'native/monitor_hwinfo_manager.h');
const journal=fs.readFileSync(baseline?path.join(baseline,'before-journal.h'):'native/monitor_hwinfo_sensor_journal.h');
const sourceOf=buf=>buf.toString('utf8').replaceAll('\r\n','\n');
const text=sourceOf(manager),sensor=sourceOf(journal);
const part=(src,start,end,include=0)=>{const a=src.indexOf(start),b=src.indexOf(end,a+start.length);assert(a>=0&&b>a,start);return src.slice(a,b+include);};
const fixture=fs.readFileSync('tools/fixtures/monitor_hwinfo_commit_power.cpp.in','utf8');
const hasReplacementGuard=text.includes('const std::function<void()>& validateReplacement={}');
const source='#define FIXTURE_SCOPED '+Number(!baseline)+'\n'+
  '#define FIXTURE_REPLACEMENT_GUARD '+Number(hasReplacementGuard)+'\n'+fixture
  .replace('// ACTUAL_ATOMIC',part(text,'inline void writeAtomic(', '\n}\n',2))
  .replace('// ACTUAL_JOURNAL',part(sensor,'template<class Ops> std::string sensorJournalBudget(', '\n}\n}',2))
  .replace('// ACTUAL_CONFIGURE',part(text,'    void configure(', '    std::string sensorBudget('))
  .replace('// ACTUAL_LAUNCH',part(text,text.includes('    void recordLaunchedProducer(')?'    void recordLaunchedProducer(':'    void launch(', '\n    bool exited('))
  .replace('// ACTUAL_REGISTRY_SET',part(text,'inline void writeSensor(', '\nstruct SensorJournalOperations'));
fs.mkdirSync(out,{recursive:true});
fs.writeFileSync(path.join(out,'fixture.cpp'),source);
fs.writeFileSync(path.join(out,'INPUT.json'),JSON.stringify({baseline:!!baseline,managerSha256:sha(manager),journalSha256:sha(journal)},null,2));
const bin=path.join(sdk,'vc/bin/Hostx64/x64'),version='10.0.26100.0';
const buildEnv={...process.env,TEMP:out,TMP:out,Path:bin+';'+path.join(process.env.SystemRoot,'System32'),
  INCLUDE:path.join(sdk,'vc/include')+';'+['ucrt','shared','um','winrt','cppwinrt'].map(s=>path.join(sdk,'sdk/Include',version,s)).join(';'),
  LIB:['vc/lib/x64','sdk/Lib/'+version+'/ucrt/x64','sdk/Lib/'+version+'/um/x64'].map(s=>path.join(sdk,s)).join(';')};
const built=spawnSync(path.join(bin,'cl.exe'),['/nologo','/std:c++20','/EHsc','/utf-8','/MT','/O2','/I'+path.resolve('native'),'/I'+path.resolve('deps/json'),path.join(out,'fixture.cpp'),'/Fo'+path.join(out,'fixture.obj'),'/Fe'+path.join(out,'fixture.exe'),'/sourceDependencies',path.join(out,'dependencies.json'),'/link','advapi32.lib','shell32.lib','ole32.lib'],{env:buildEnv,cwd:out,windowsHide:true,encoding:'utf8',timeout:60000});
fs.writeFileSync(path.join(out,'compile.log'),(built.stdout??'')+(built.stderr??'')+String(built.error??''));
assert.equal(built.status,0,built.stdout+built.stderr+String(built.error??''));
const origin=path.join(out,'RESULT.json');
const run=spawnSync(path.join(out,'fixture.exe'),[path.join(out,'scratch'),origin],{env:buildEnv,cwd:out,windowsHide:true,encoding:'utf8',timeout:30000});
fs.writeFileSync(path.join(out,'run.log'),(run.stdout??'')+(run.stderr??'')+String(run.error??''));
const result=JSON.parse(fs.readFileSync(origin,'utf8'));
assert.equal(run.status,baseline?1:0);
assert.equal(result.checks.length,10);
const failed=result.checks.filter(c=>!c.ok).map(c=>c.name);
assert.deepEqual(failed,baseline?result.checks.slice(0,-1).map(c=>c.name):[]);
console.log(JSON.stringify({out,baseline:!!baseline,checks:result.checks.length,failed}));
