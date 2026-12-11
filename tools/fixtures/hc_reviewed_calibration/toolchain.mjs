// Offline calibration fixtures only. Child shell environment; no global changes.
import fs from 'node:fs';import path from 'node:path';
import assert from 'node:assert/strict';

// Reject redirected ancestors before the first mkdir, including when several
// missing path components were requested. A fixture never reuses a run leaf.
export function makeFreshCalibrationFixtureOutput(workspace, output) {
 const base=path.resolve(workspace), out=path.resolve(output), rel=path.relative(base,out);
 assert(rel && !path.isAbsolute(rel) && rel!=='..' && !rel.startsWith('..'+path.sep),
   'Fixture output must be a strict child of the workspace');
 const check=(dir, entry=fs.lstatSync(dir))=>{
   assert(entry.isDirectory() && !entry.isSymbolicLink() &&
     path.relative(dir,fs.realpathSync.native(dir))==='', 'Fixture output ancestor is redirected or not a directory: '+dir);
 };
 for(let dir=base;;dir=path.dirname(dir)){
   check(dir);
   if(path.dirname(dir)===dir)break;
 }
 const parts=rel.split(path.sep);
 // Check all existing descendants first; stop at the first missing component.
 let parent=base, n=0;
 for(;n<parts.length;++n){
   const dir=path.join(parent,parts[n]), entry=fs.lstatSync(dir,{throwIfNoEntry:false});
   if(!entry)break;
   check(dir,entry);
   assert(n+1<parts.length, 'Fresh fixture output required: '+dir);
   parent=dir;
 }
 for(;n<parts.length;++n){
   check(parent);
   const dir=path.join(parent,parts[n]);
   fs.mkdirSync(dir);
   check(dir);
   parent=dir;
 }
 return out;
}
// Only for a default run leaf just created by this fixture. Validate the
// entire tree before unlinking anything; explicit evidence is never passed here.
export function reclaimCalibrationFixtureScratch(workspace, output) {
 const parent=path.resolve(workspace,'Temp'), out=path.resolve(output);
 assert(path.relative(parent,path.dirname(out))==='' && /^lc-[0-9a-f]{12}$/.test(path.basename(out)),
   'Refusing to reclaim a non-fixture scratch leaf');
 return reclaimVerifiedFixtureTree(out);
}
// This fixed slot is reserved by an exclusive mkdir in the directed Win5
// runner. A stale slot fails closed; a new invocation never claims it.
export function reclaimWin5ForegroundFixtureScratch(workspace, output, identity) {
 const expected=path.resolve(workspace,'Testing/YMCC/Evidence/Build/S30-win5rv');
 assert(path.relative(expected,path.resolve(output))==='', 'Refusing to reclaim a non-Win5 scratch slot');
 return reclaimOwnedFixtureScratch(workspace,expected,identity,'Win5 scratch slot');
}
export function reclaimOwnedFixtureScratch(workspace, output, identity, label='fixture scratch slot') {
 const expected=path.resolve(output), rel=path.relative(path.resolve(workspace),expected);
 assert(rel && !path.isAbsolute(rel) && rel!=='..' && !rel.startsWith('..'+path.sep),
   'Refusing to reclaim scratch outside the workspace');
 const verifyOwner=()=>{
   const current=fs.lstatSync(expected,{bigint:true});
   assert(current.isDirectory() && !current.isSymbolicLink() && identity?.ino>0n &&
     current.dev===identity.dev && current.ino===identity.ino && current.birthtimeNs===identity.birthtimeNs,
     'Refusing to reclaim a replaced '+label+': '+expected);
 };
 verifyOwner();
 return reclaimVerifiedFixtureTree(expected,verifyOwner);
}
function reclaimVerifiedFixtureTree(out,beforeUnlink){
 const check=(p)=>{
   const stat=fs.lstatSync(p);
   assert(!stat.isSymbolicLink() && path.relative(p,fs.realpathSync.native(p))==='', 'Redirected fixture scratch: '+p);
   return stat;
 };
 for(let p=out;;p=path.dirname(p)){
   assert(check(p).isDirectory(),'Scratch root is not a directory');
   if(path.dirname(p)===p)break;
 }
 const files=[], dirs=[];
 let bytes=0;
 const visit=(dir)=>{
   for(const name of fs.readdirSync(dir)){
     const p=path.join(dir,name), st=check(p);
     if(st.isDirectory())visit(p);
     else{assert(st.isFile() && st.nlink===1,'Unexpected fixture scratch entry: '+p);files.push(p);bytes+=st.size;}
   }
   dirs.push(dir);
 };
 visit(out);
 beforeUnlink?.();
 for(const p of files)fs.unlinkSync(p);
 for(const p of dirs)fs.rmdirSync(p);
 assert(!fs.existsSync(out),'Fixture scratch still present');
 return {files:files.length,bytes};
}
// Use only with a verified fixture-owned output directory. Canonicalize the
// Windows environment keys so a differently cased inherited value cannot win.
export function calibrationFixtureChildEnvironment(out, inherited=process.env) {
 const temp=path.resolve(out);
 const redirected=new Set(['TEMP','TMP','TMPDIR','VSCMD_SKIP_SENDTELEMETRY']);
 return {...Object.fromEntries(Object.entries(inherited).filter(([key])=>!redirected.has(key.toUpperCase()))),
   TEMP:temp,TMP:temp,TMPDIR:temp,VSCMD_SKIP_SENDTELEMETRY:'1'};
}
export function calibrationToolchainPreamble(vcvars,{boundInheritedPath=false}={}) {
 const windows=process.env.SystemRoot||'C:/Windows',sdk='C:/Program Files (x86)/Windows Kits/10';
 const versions=fs.readdirSync(path.join(sdk,'Include')).filter(v=>/^\d+(?:\.\d+){3}$/.test(v)).sort((a,b)=>b.localeCompare(a,undefined,{numeric:true}));
 const version=versions.find(v=>['Include/'+v+'/ucrt/crtdbg.h','Include/'+v+'/um/Windows.h','Lib/'+v+'/ucrt/x64/ucrt.lib','Lib/'+v+'/um/x64/kernel32.lib'].every(f=>fs.existsSync(path.join(sdk,f))));
 if(!version||!fs.existsSync(vcvars))throw Error('Complete installed x64 MSVC/Windows SDK required');
 for(const p of [windows,sdk,vcvars])if(/["%\r\n]/.test(p))throw Error('Unsupported toolchain path');
 const include=['ucrt','shared','um','winrt','cppwinrt'].map(f=>path.join(sdk,'Include',version,f)).join(';');
 const libs=['ucrt','um'].map(f=>path.join(sdk,'Lib',version,f,'x64')).join(';');
 const boundedPath=[path.join(windows,'System32'),windows,path.join(windows,'System32/Wbem'),path.join(windows,'System32/WindowsPowerShell/v1.0')].join(';');
 return ['@echo off',...(boundInheritedPath?[`set "PATH=${boundedPath}"`]:[]),`call "${vcvars}" >nul`,'if errorlevel 1 exit /b 1',`set "PATH=${path.join(windows,'System32')};${windows};%VCToolsInstallDir%bin\\Hostx64\\x64;%PATH%"`,`set "WindowsSdkDir=${sdk}/"`,`set "WindowsSDKVersion=${version}/"`,`set "INCLUDE=${include};%INCLUDE%"`,`set "LIB=${libs};%LIB%"`].join('\r\n')+'\r\n';
}
