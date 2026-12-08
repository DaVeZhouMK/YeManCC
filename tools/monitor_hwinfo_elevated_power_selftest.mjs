// Exact elevated CLI and launch wrapper, compiled with inert producer operations.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';

const args=process.argv.slice(2);
const options=new Map();
for(let i=0;i<args.length;i+=2){
  assert(['--out','--sdk-root','--baseline-manager'].includes(args[i])&&args[i+1]&&!options.has(args[i]));
  options.set(args[i],path.resolve(args[i+1]));
}
const out=options.get('--out'),sdk=options.get('--sdk-root');
assert(out&&sdk,'Pass --out and --sdk-root explicitly');
const baseline=options.get('--baseline-manager');
const data=fs.readFileSync(baseline??'native/monitor_hwinfo_manager.h');
const text=data.toString('utf8').replaceAll('\r\n','\n');
const part=(start,end)=>{const a=text.indexOf(start),b=text.indexOf(end,a+start.length);assert(a>=0&&b>a,start);return text.slice(a,b+2);};
const wrapper=part('inline Result run(', '\n}\ninline Json asJson').replace('inline Result run(','inline Result runScopedWrapper(');
const parser=part('inline bool tryCommandLine(', '\n}\n}').replace('inline bool tryCommandLine(','inline bool tryScopedCommandLine(');
const fixture=fs.readFileSync('tools/fixtures/monitor_hwinfo_elevated_power.cpp.in','utf8');
const source='#define FIXTURE_SCOPED '+Number(!baseline)+'\n'+fixture.replace('// ACTUAL_CHILD_PARSER',parser).replace('// ACTUAL_PARENT_WRAPPER',wrapper);
fs.mkdirSync(out,{recursive:true});
fs.writeFileSync(path.join(out,'fixture.cpp'),source);
fs.writeFileSync(path.join(out,'INPUT.json'),JSON.stringify({baseline:!!baseline,managerSha256:createHash('sha256').update(data).digest('hex')},null,2));
const bin=path.join(sdk,'vc/bin/Hostx64/x64'),version='10.0.26100.0';
const buildEnv={...process.env,TEMP:out,TMP:out,Path:bin+';'+path.join(process.env.SystemRoot,'System32'),
  INCLUDE:path.join(sdk,'vc/include')+';'+['ucrt','shared','um','winrt','cppwinrt'].map(s=>path.join(sdk,'sdk/Include',version,s)).join(';'),
  LIB:['vc/lib/x64','sdk/Lib/'+version+'/ucrt/x64','sdk/Lib/'+version+'/um/x64'].map(s=>path.join(sdk,s)).join(';')};
const built=spawnSync(path.join(bin,'cl.exe'),['/nologo','/std:c++20','/EHsc','/utf-8','/MT','/O2','/I'+path.resolve('native'),'/I'+path.resolve('deps/json'),path.join(out,'fixture.cpp'),'/Fo'+path.join(out,'fixture.obj'),'/Fe'+path.join(out,'fixture.exe'),'/sourceDependencies',path.join(out,'dependencies.json'),'/link','advapi32.lib','shell32.lib','ole32.lib'],{env:buildEnv,cwd:out,windowsHide:true,encoding:'utf8',timeout:60000});
fs.writeFileSync(path.join(out,'compile.log'),(built.stdout??'')+(built.stderr??'')+String(built.error??''));
assert.equal(built.status,0,built.stdout+built.stderr+String(built.error??''));
const origin=path.join(out,'RESULT.json');
const run=spawnSync(path.join(out,'fixture.exe'),[origin],{env:buildEnv,cwd:out,windowsHide:true,encoding:'utf8',timeout:30000});
fs.writeFileSync(path.join(out,'run.log'),(run.stdout??'')+(run.stderr??'')+String(run.error??''));
const result=JSON.parse(fs.readFileSync(origin,'utf8')),failed=result.checks.filter(c=>!c.ok);
assert.equal(run.status,baseline?1:0);
if(baseline){
  assert.equal(result.checks.length,2);assert.equal(failed.length,2);
  assert.equal(failed[1].childExit,73,'old child reached unscoped manager despite revoke');
}else assert.equal(failed.length,0);
console.log(JSON.stringify({out,baseline:!!baseline,checks:result.checks.length,failed}));
