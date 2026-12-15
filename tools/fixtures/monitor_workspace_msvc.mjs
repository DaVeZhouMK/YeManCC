import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {bootFixtureChildEnvironment,displayOwnerDirectory} from '../boot_modes_fixture/harness.mjs';

// Existing offline toolchain used by the monitor control-feed fixture.
// Its location is read-only; it is not the parent of build outputs.
const workspace=path.resolve('G:/YeManCC-Work');
export function workspaceMsvcRoot(){
  const preferred=displayOwnerDirectory(path.join(workspace,'Environment/Toolchains/SleepSdk6'));
  // An incomplete/redirected installation must never silently mix SDKs.
  const root=fs.lstatSync(preferred,{throwIfNoEntry:false})?preferred:path.join(workspace,'Temp/SleepSdk6');
  directory(root);
  directory(path.join(root,'vc'));
  directory(path.join(root,'sdk'));
  return root;
}
function directory(name){
  const dir=displayOwnerDirectory(name);
  assert(fs.lstatSync(dir).isDirectory(),'Monitor tool directory missing');
  return dir;
}
function executable(file){
  directory(path.dirname(file));
  assert(fs.lstatSync(file).isFile()&&!path.relative(file,fs.realpathSync.native(file)),'Redirected monitor compiler tool');
  return file;
}
export function monitorWorkspaceMsvc(work,{compiler,include,lib}={}){
  const tools=workspaceMsvcRoot();
  const vc=executable(path.resolve(compiler||path.join(tools,'vc/bin/Hostx64/x64/cl.exe')));
  const bin=path.dirname(vc);
  executable(path.join(bin,'link.exe'));
  const sdk=path.join(tools,'sdk');
  const folders=(provided,defaults)=>(provided?provided.split(';').filter(Boolean):defaults)
    .map(p=>directory(path.resolve(p))).join(';');
  const env=bootFixtureChildEnvironment(work);
  for(const key of Object.keys(env))if(/^(path|libpath|include|lib)$/i.test(key))delete env[key];
  env.PATH=[bin,path.join(process.env.SystemRoot||'C:/Windows','System32')].join(';');
  env.INCLUDE=folders(include,[path.join(bin,'../../../include'),
    ...['ucrt','shared','um','winrt','cppwinrt'].map(p=>path.join(sdk,'Include/10.0.26100.0',p))]);
  env.LIB=folders(lib,[path.join(bin,'../../../lib/x64'),
    ...['ucrt','um'].map(p=>path.join(sdk,'Lib/10.0.26100.0',p,'x64'))]);
  env.VSCMD_SKIP_SENDTELEMETRY='1';
  return {vc,env};
}
