// Project the production IPC binding, registration and manager into inert ports.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';

const args=process.argv.slice(2);
const options=new Map();
for(let i=0;i<args.length;i+=2){
  assert(['--out','--sdk-root','--baseline-main'].includes(args[i])&&args[i+1]&&!options.has(args[i]));
  options.set(args[i],path.resolve(args[i+1]));
}
const out=options.get('--out'),sdk=options.get('--sdk-root');
assert(out&&sdk,'Pass --out and --sdk-root explicitly');
const baseline=options.get('--baseline-main');
const data=fs.readFileSync(baseline??'native/main.cpp');
const main=data.toString('utf8').replaceAll('\r\n','\n');
const part=(start,end)=>{const a=main.indexOf(start),b=main.indexOf(end,a+start.length);assert(a>=0&&b>a,start);return main.slice(a,b);};
const registration=part('    ipc_on("monitor.hwinfo.manage",','    const auto monitorRequestPower=');
const asyncFn=part('static bool ipc_cmd_async(','\n}\n')+'\n}';
const captured=baseline?'':part('struct HWiNFOQueuedPower {','static ymcc::hwinfo::Result nativeHWiNFOManage(');
const manager=part('static ymcc::hwinfo::Result nativeHWiNFOManage(','static bool monitorLaunchHWiNFORecovery(');
const binding=baseline?'':part('static json monitorHWiNFOManageRequest(','static IpcFn bindMonitorHWiNFOManageRequest(')+
  part('static IpcFn bindMonitorHWiNFOManageRequest(','\n}\n')+'\n}';
const previousSelection=main.match(/^ +IpcFn fn = (?:cmd=="monitor\.hwinfo\.manage" \? bindMonitorHWiNFOManageRequest\(\) : )?it->second;$/m)?.[0];
const selection=previousSelection??(!baseline?main.match(/^ +IpcFn fn = vibration \? std::move\(vibration\) : receiverBound \? receiverBound :\n +cmd=="monitor\.hwinfo\.manage" \? bindMonitorHWiNFOManageRequest\(\) : it->second;$/m)?.[0]:undefined);
assert(selection&&(baseline?!selection.includes('bindMonitor'):selection.includes('bindMonitor')));
const fixture=fs.readFileSync('tools/fixtures/monitor_hwinfo_native_ipc.cpp.in','utf8');
const source=(baseline?'#define YMCC_BASELINE 1\n':'')+fixture.replace('// MANAGER_SCOPE',captured).replace('// MANAGER_BODY',manager)
  .replace('// REQUEST_BINDING',binding).replace('// ASYNC_PREDICATE',asyncFn)
  .replace('// REGISTER',registration).replace('// SELECT',selection);
fs.mkdirSync(out,{recursive:true});
assert.equal(fs.readdirSync(out).length, 0, 'Use a fresh or empty output directory');
fs.closeSync(fs.openSync(path.join(out, '.fixture-output.claim'), 'wx'));
fs.writeFileSync(path.join(out,'ipc.cpp'),source);
fs.writeFileSync(path.join(out,'INPUT.json'),JSON.stringify({baseline:!!baseline,mainSha256:createHash('sha256').update(data).digest('hex')},null,2));
const bin=path.join(sdk,'vc/bin/Hostx64/x64'),version='10.0.26100.0';
const buildEnv={...process.env,TEMP:out,TMP:out,Path:bin+';'+path.join(process.env.SystemRoot,'System32'),
  INCLUDE:path.join(sdk,'vc/include')+';'+['ucrt','shared','um','winrt','cppwinrt'].map(s=>path.join(sdk,'sdk/Include',version,s)).join(';'),
  LIB:['vc/lib/x64','sdk/Lib/'+version+'/ucrt/x64','sdk/Lib/'+version+'/um/x64'].map(s=>path.join(sdk,s)).join(';')};
const built=spawnSync(path.join(bin,'cl.exe'),['/nologo','/std:c++20','/EHsc','/utf-8','/MT','/O2','/I'+path.resolve('native'),'/I'+path.resolve('deps/json'),path.join(out,'ipc.cpp'),'/Fo'+path.join(out,'ipc.obj'),'/Fe'+path.join(out,'ipc.exe'),'/sourceDependencies',path.join(out,'dependencies.json'),'/link','advapi32.lib','shell32.lib','ole32.lib'],{env:buildEnv,cwd:out,windowsHide:true,encoding:'utf8',timeout:60000});
fs.writeFileSync(path.join(out,'compile.log'),(built.stdout??'')+(built.stderr??'')+String(built.error??''));
assert.equal(built.status,0,built.stdout+built.stderr+String(built.error??''));
const origin=path.join(out,'RESULT.json');
const run=spawnSync(path.join(out,'ipc.exe'),[origin],{env:buildEnv,cwd:out,windowsHide:true,encoding:'utf8',timeout:10000});
fs.writeFileSync(path.join(out,'run.log'),(run.stdout??'')+(run.stderr??'')+String(run.error??''));
const result=JSON.parse(fs.readFileSync(origin,'utf8'));
const failed=result.checks.filter(c=>!c.ok).map(c=>c.name);
assert.equal(run.status,baseline?1:0);
assert.deepEqual(failed,baseline?['new Ready cannot grant an old request','closed ingress cannot borrow later Ready','sticky revoke with identical public fields','direct registry invocation grants no permit','registered permit stays revoked during producer work']:[]);
const buildArtifacts = ['ipc.exe', 'ipc.obj'].map(name => {
  const bytes = fs.readFileSync(path.join(out, name));
  return {name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex')};
});
for (const artifact of buildArtifacts) {
  fs.unlinkSync(path.join(out, artifact.name));
}
const receipt = {out, baseline: !!baseline, checks: result.checks.length, failed,
  exitCode: run.status, removedBuildFiles: buildArtifacts};
fs.writeFileSync(path.join(out, 'BUILD-RETIREMENT.json'), JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify(receipt));
