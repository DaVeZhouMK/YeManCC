import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {TOUCH_SOURCE_INPUTS} from './adapters.mjs';
import {monitorWorkspaceMsvc} from '../../../fixtures/monitor_workspace_msvc.mjs';
import {fixtureOutputDirectory,bootFixtureOutputFile,bootFixtureChildEnvironment} from '../../../boot_modes_fixture/harness.mjs';
const exec=promisify(execFile);
export const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
export async function compileTouchFixture({repoRoot,workDir,name,source,generated={}}){
 if(!/^[a-z][a-z0-9-]*$/.test(name))throw Error('TOUCH_BUILD_NAME_INVALID');
 const dir=fixtureOutputDirectory(path.join(workDir,name)),executable=path.join(dir,name+'.exe');
 fs.mkdirSync(dir);
 for(const [file,text] of Object.entries(generated))
  fs.writeFileSync(bootFixtureOutputFile(dir,file),text,{flag:'wx'});
 const {vc,env}=monitorWorkspaceMsvc(dir);
 const dump=path.join(path.dirname(vc),'dumpbin.exe');
 if(!fs.lstatSync(dump).isFile()||path.relative(dump,fs.realpathSync.native(dump)))throw Error('TOUCH_IMPORT_CHECKER_INVALID');
 const options={cwd:dir,env,windowsHide:true,timeout:60000,maxBuffer:4e6};
 const args=['/nologo','/std:c++20','/DUNICODE','/D_UNICODE','/EHsc','/O1','/Gy','/MT','/utf-8',
  '/I'+dir,'/I'+path.join(repoRoot,'native'),'/I'+path.join(repoRoot,'deps/json'),'/I'+repoRoot,
  source,'/Fo:'+path.join(dir,'fixture.obj'),'/Fe:'+executable,'/link','/OPT:REF','/INCREMENTAL:NO',
  '/NODEFAULTLIB:user32.lib','/NODEFAULTLIB:gdi32.lib','/NODEFAULTLIB:shell32.lib'];
 let imports;
 try{
  const r=await exec(vc,args,options);
  fs.writeFileSync(path.join(dir,'compile.log'),r.stdout+r.stderr,{flag:'wx'});
  imports=(await exec(dump,['/imports',executable],options)).stdout;
  if(!imports.trim())throw Error('TOUCH_IMPORT_LIST_EMPTY');
  fs.writeFileSync(path.join(dir,'imports.txt'),imports,{flag:'wx'});
 }catch(error){
  throw Error('TOUCH_FIXTURE_BUILD_FAILED:'+name+':'+String(error.stdout||error.stderr||error.message).slice(0,1800));
 }
 const forbidden=['user32.dll','win32u.dll','gdi32.dll','shell32.dll','ole32.dll','hid.dll','setupapi.dll','xinput1_4.dll','sendinput','injecttouchinput','setwindowshook','setwineventhook','getasynckeystate'].filter(x=>imports.toLowerCase().includes(x));
 if(forbidden.length)throw Error('TOUCH_UNSAFE_IMPORT:'+forbidden.join(','));
 return {dir,executable,executableSha256:digest(fs.readFileSync(executable)),importAudit:{status:'PASS',forbidden,sha256:digest(imports)}};
}
export function collectTouchSources(repoRoot){return [...TOUCH_SOURCE_INPUTS].sort().map(p=>({path:p,sha256:digest(fs.readFileSync(path.join(repoRoot,p)))}));}
export async function runTouchExecutable(compiled,args=[]){
 let stdout,exitCode=0;
 try{({stdout}=await exec(compiled.executable,args,{cwd:compiled.dir,env:bootFixtureChildEnvironment(compiled.dir),windowsHide:true,timeout:30000,maxBuffer:8e6}));}
 catch(error){if(typeof error.code!=='number')throw error;stdout=error.stdout;exitCode=error.code;}
 return {stdout,exitCode};
}


