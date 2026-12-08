// Production RTSS profile runner, helper and IPC against one owned mock SDK.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const args=process.argv.slice(2),options=new Map();
for(let i=0;i<args.length;i+=2){
  assert(['--out','--sdk-root','--baseline-dir'].includes(args[i])&&args[i+1]&&!options.has(args[i]));
  options.set(args[i],path.resolve(args[i+1]));
}
const out=options.get('--out'),sdk=options.get('--sdk-root'),before=options.get('--baseline-dir');
assert(out&&sdk,'Pass --out and --sdk-root explicitly');
const mainFile=before?path.join(before,'before-main.cpp'):'native/main.cpp';
const clientFile=before?path.join(before,'before-client.h'):'native/rtss_client.h';
const helper=before?path.join(before,'before-helper.cpp'):'native/rtss/profile_helper.cpp';
const read=file=>fs.readFileSync(file,'utf8').replaceAll('\r\n','\n');
const main=read(mainFile),client=read(clientFile);
const part=(s,start,end,include=0)=>{const a=s.indexOf(start),b=s.indexOf(end,a+start.length);assert(a>=0&&b>a,start);return s.slice(a,b+include);};
const fixture=read('tools/fixtures/rtss_profile_power.cpp.in');
const source='#define FIXTURE_SCOPED '+Number(!before)+'\n'+fixture
  .replace('// ACTUAL_POLICY',part(main,'class PowerPolicyWriteScope {','static PowerPolicyWriteScope requireMediaReadPermit('))
  .replace('// ACTUAL_RUNNER',part(main,'static bool sgRunExeSync(','\n}\n',2))
  .replace('// ACTUAL_CLIENT',part(client,'static std::mutex g_rtssBridgeMx;','struct RtssBridgeSearch'))
  .replace('// ACTUAL_INGRESS',before?'':part(main,'static json rtssReloadRequest(','enum class RtssOverlayOperation'))
  .replace('// BASELINE_REGISTRATION',before?part(main,'    ipc_on("rtss.reloadProfiles",','    const auto withRtssOverlayPower='):'');
fs.mkdirSync(out,{recursive:true});
fs.writeFileSync(path.join(out,'fixture.cpp'),source);
const files=[mainFile,clientFile,helper,'native/rtss/profile_power.h'];
fs.writeFileSync(path.join(out,'INPUT.json'),JSON.stringify(Object.fromEntries(files.map(file=>[file,createHash('sha256').update(fs.readFileSync(file)).digest('hex')])),null,2));
const bin=path.join(sdk,'vc/bin/Hostx64/x64'),version='10.0.26100.0';
const env={...process.env,TEMP:out,TMP:out,Path:bin+';'+path.join(process.env.SystemRoot,'System32'),
  INCLUDE:path.join(sdk,'vc/include')+';'+['ucrt','shared','um','winrt','cppwinrt'].map(s=>path.join(sdk,'sdk/Include',version,s)).join(';'),
  LIB:['vc/lib/x64','sdk/Lib/'+version+'/ucrt/x64','sdk/Lib/'+version+'/um/x64'].map(s=>path.join(sdk,s)).join(';')};
const build=(name,input,target,options=[])=>{
  const built=spawnSync(path.join(bin,'cl.exe'),['/nologo','/std:c++20','/EHsc','/utf-8','/MT','/O2','/I'+path.resolve('native'),'/I'+path.resolve('native/rtss'),'/I'+path.resolve('deps/json'),...options,path.resolve(input),'/Fo'+path.join(out,name+'.obj'),'/Fe'+path.join(out,target),'/sourceDependencies',path.join(out,name+'-dependencies.json'),'/link','advapi32.lib','user32.lib','shell32.lib','ole32.lib'],{env,cwd:out,windowsHide:true,encoding:'utf8',timeout:60000});
  const log=(built.stdout??'')+(built.stderr??'')+String(built.error??'');
  fs.writeFileSync(path.join(out,name+'-compile.log'),log);
  assert.equal(built.status,0,log);
};
build('fake','tools/fixtures/rtss_profile_power_fake_sdk.cpp','RTSSHooks64.dll',['/LD']);
build('helper',helper,'YMCCRtssProfileHelper.exe');
build('fixture',path.join(out,'fixture.cpp'),'fixture.exe');
fs.writeFileSync(path.join(out,'RTSS.exe'),'Fixture identity sentinel, never an executable.');
const origin=path.join(out,'RESULT.json');
const run=spawnSync(path.join(out,'fixture.exe'),[out,origin],{env,cwd:out,windowsHide:true,encoding:'utf8',timeout:20000});
fs.writeFileSync(path.join(out,'run.log'),(run.stdout??'')+(run.stderr??'')+String(run.error??''));
const result=JSON.parse(fs.readFileSync(origin,'utf8'));
assert.equal(run.status,before?1:0);
assert.equal(result.checks.length,before?8:13);
const failed=result.checks.filter(c=>!c.ok).map(c=>c.name);
assert.deepEqual(failed,before?result.checks.filter((_,i)=>![3,4,6].includes(i)).map(c=>c.name):[]);
console.log(JSON.stringify({out,before:!!before,checks:result.checks.length,failed}));
