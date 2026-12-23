// Production RTSS profile runner, helper and IPC against one owned mock SDK.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {bootFixtureChildEnvironment,displayOwnerDirectory} from './boot_modes_fixture/harness.mjs';
const args=process.argv.slice(2),options=new Map();
const ephemeral=args[0]==='--ephemeral';
if(ephemeral)args.shift();
for(let i=0;i<args.length;i+=2){
  assert(['--out','--sdk-root','--baseline-dir'].includes(args[i])&&args[i+1]&&!options.has(args[i]));
  options.set(args[i],displayOwnerDirectory(args[i+1]));
}
const explicitOut=options.get('--out'),sdk=options.get('--sdk-root'),before=options.get('--baseline-dir');
assert(sdk&&ephemeral!==Boolean(explicitOut),'Pass --sdk-root and either --out or leading --ephemeral');
const mainFile=before?path.join(before,'before-main.cpp'):'native/main.cpp';
const clientFile=before?path.join(before,'before-client.h'):'native/rtss_client.h';
const helper=before?path.join(before,'before-helper.cpp'):'native/rtss/profile_helper.cpp';
const read=file=>fs.readFileSync(file,'utf8').replaceAll('\r\n','\n');
const main=read(mainFile),client=read(clientFile);
const part=(s,start,end,include=0)=>{const a=s.indexOf(start),b=s.indexOf(end,a+start.length);assert(a>=0&&b>a,start);return s.slice(a,b+include);};
const fixture=read('tools/fixtures/rtss_profile_power.cpp.in');
// Extract the reload owner only. The legacy bridge may have its own #ifdef.
const clientEnd=client.includes('#ifdef YMCC_RTSS_LEGACY_BRIDGE_FIXTURE\nstruct RtssBridgeSearch')
  ? '#ifdef YMCC_RTSS_LEGACY_BRIDGE_FIXTURE\nstruct RtssBridgeSearch' : 'struct RtssBridgeSearch';
const source='#define FIXTURE_SCOPED '+Number(!before)+'\n'+fixture
  .replace('// ACTUAL_POLICY',part(main,'class PowerPolicyWriteScope {','static PowerPolicyWriteScope requireMediaReadPermit('))
  .replace('// ACTUAL_ATOMIC_WRITE',before?'':part(main,'bool sgWriteFileAtomicFlags(const std::wstring& path, const std::string& content, bool durable,','static bool sgWriteFileAtomic(const'))
  .replace('// ACTUAL_CONFIG_TEXT',before?'':part(main,'static std::string decodeWindowsConfigText(','static void reg_fs() {'))
  .replace('// ACTUAL_FILE_INGRESS',before?'':part(main,'    ipc_on("fs.writeTextFileAtomic",','    // Frontend must discover the same effective root'))
  .replace('// ACTUAL_RUNNER',part(main,'static bool sgRunExeSync(','\n}\n',2))
  .replace('// ACTUAL_CLIENT',part(client,'static std::mutex g_rtssBridgeMx;',clientEnd))
  .replace('// ACTUAL_INGRESS',before?'':part(main,'static json rtssReloadRequest(','enum class RtssOverlayOperation'))
  .replace('// BASELINE_REGISTRATION',before?part(main,'    ipc_on("rtss.reloadProfiles",','    const auto withRtssOverlayPower='):'');
const files=[mainFile,clientFile,helper,'native/rtss/profile_power.h','native/monitor_rtss_config_evidence.h','tools/fixtures/rtss_profile_power.cpp.in','tools/fixtures/rtss_profile_power_fake_sdk.cpp'];
const inputHashes=Object.fromEntries(files.map(file=>[file,createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));
function runFixture(out){
try { fs.mkdirSync(out); } catch (error) { if(error.code!=='EEXIST')throw error; }
displayOwnerDirectory(out);
assert(fs.lstatSync(out).isDirectory()&&fs.readdirSync(out).length===0,'Fixture output must be an empty ordinary directory');
// The first exclusive write also prevents two runs from sharing an empty slot.
fs.writeFileSync(path.join(out,'fixture.cpp'),source,{flag:'wx'});
fs.writeFileSync(path.join(out,'INPUT.json'),JSON.stringify(inputHashes,null,2),{flag:'wx'});
const bin=path.join(sdk,'vc/bin/Hostx64/x64'),version='10.0.26100.0';
const inherited=Object.fromEntries(Object.entries(process.env).filter(([name])=>!['PATH','INCLUDE','LIB','LIBPATH'].includes(name.toUpperCase())));
const env={...bootFixtureChildEnvironment(out,inherited),Path:bin+';'+path.join(process.env.SystemRoot,'System32'),VSCMD_SKIP_SENDTELEMETRY:'1',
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
const resources=[];
if(!before){
  const rc=path.join(out,'mock-version.rc'),res=path.join(out,'mock-version.res');
  fs.writeFileSync(rc,'1 VERSIONINFO\nFILEVERSION 7,3,8,28315\nBEGIN\nEND\n');
  const built=spawnSync(path.join(sdk,'sdk/bin',version,'x64/rc.exe'),['/nologo','/fo',res,rc],{env,cwd:out,windowsHide:true,encoding:'utf8',timeout:10000});
  assert.equal(built.status,0,(built.stdout??'')+(built.stderr??'')+String(built.error??''));
  resources.push(res);
}
build('fixture',path.join(out,'fixture.cpp'),'fixture.exe',resources);
fs.writeFileSync(path.join(out,'RTSS.exe'),'Fixture identity sentinel, never an executable.');
const origin=path.join(out,'RESULT.json');
const run=spawnSync(path.join(out,'fixture.exe'),[out,origin],{env,cwd:out,windowsHide:true,encoding:'utf8',timeout:20000});
fs.writeFileSync(path.join(out,'run.log'),(run.stdout??'')+(run.stderr??'')+String(run.error??''));
assert(fs.existsSync(origin),'Fixture produced no result: '+(run.stderr??'')+String(run.error??'')+' (exit '+run.status+')');
const result=JSON.parse(fs.readFileSync(origin,'utf8'));
const failed=result.checks.filter(c=>!c.ok).map(c=>c.name);
assert.equal(run.status,before?1:0,JSON.stringify({status:run.status,failed}));
assert.equal(result.checks.length,before?8:38);
assert.deepEqual(failed,before?result.checks.filter((_,i)=>![3,4,6].includes(i)).map(c=>c.name):[]);
return {out,before:!!before,checks:result.checks.length,failed,syntheticProfile:result.syntheticProfile};
}

function cleanOwnedSlot(out,owner){
  displayOwnerDirectory(out);
  const current=fs.lstatSync(out,{bigint:true});
  assert(current.isDirectory()&&current.dev===owner.dev&&current.ino===owner.ino&&current.birthtimeNs===owner.birthtimeNs,'Fixture slot was replaced');
  const items=fs.readdirSync(out,{withFileTypes:true});
  assert(items.every(item=>item.isFile()),'Unexpected non-file in fixture slot; refusing to delete');
  let bytes=0;
  const ownedFiles=items.map(item=>{
    const file=path.join(out,item.name);
    const stat=fs.lstatSync(file);
    assert(stat.isFile()&&stat.nlink===1&&!path.relative(file,fs.realpathSync.native(file)),'Fixture file was redirected or shared');
    bytes+=stat.size;
    return file;
  });
  for(const file of ownedFiles)fs.unlinkSync(file);
  fs.rmdirSync(out);
  return {files:items.length,bytes};
}

if(ephemeral){
  const scratch=displayOwnerDirectory('G:/YeManCC-Work/Temp');
  const out=fs.mkdtempSync(path.join(scratch,'rtss-profile-'));
  const owner=fs.lstatSync(out,{bigint:true});
  let result,cleanup;
  try { result=runFixture(out); }
  finally {
    cleanup=cleanOwnedSlot(out,owner);
    if(!result)console.error(JSON.stringify({out,cleanup}));
  }
  console.log(JSON.stringify({...result,cleanup}));
}else{
  console.log(JSON.stringify(runFixture(explicitOut)));
}
