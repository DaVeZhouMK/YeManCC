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
// The explicit output is newly allocated and retained. Both modes own child temp.
// For direct compiler/native invocations only. Keep both explicit subtrees
// and automatic scratch intact when a child has no terminal receipt.
export async function withTrackedMotionOutput(workspace, requested, run) {
 const {spawnSync}=await import('node:child_process');
 let terminal=true;
 function execute(...args){
  assert(terminal,'Previous motion fixture child unconfirmed');
  terminal=false;
  const result=spawnSync(...args);
  terminal=Number.isInteger(result.status)&&!result.signal&&!result.error;
  if(!terminal)throw result.error??Error('Motion fixture child unconfirmed');
  return result;
 }
 const ready=()=>terminal;
 const invoke=(dir,keep)=>run(dir,keep,execute,ready);
 if(requested===undefined)return withCalibrationRun(workspace,true,dir=>invoke(dir,false),ready);
 return withMotionOutput(workspace,requested,invoke);
}

export async function withMotionOutput(workspace, requested, run) {
 if(requested===undefined)return withCalibrationRun(workspace,true,out=>run(out,false));
 const {withFreshFixtureOutput}=await import('../hwinfo_fixture_output.mjs');
 assert(requested,'Missing motion evidence directory');
 return withFreshFixtureOutput(path.resolve(requested),async dir=>{
   const out=path.resolve(dir);
   const keys=['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'];
   const previous=keys.map(k=>process.env[k]);
   try{
     for(const key of keys)process.env[key]=out;
     return await run(out,true);
   }finally{
     keys.forEach((k,i)=>{if(previous[i]===undefined)delete process.env[k];else process.env[k]=previous[i]});
   }
 },{boundedOutput:true});
}
// Retained outputs have their own caller and lifetime. Only our temporary leaf
// can be retired here, even when setup fails before the fixture's try block.
export async function withCalibrationRun(workspace,temporary,run,canRetire=()=>true){
 if(!temporary)return run();
 const {withStandaloneOutputWriter,checkContents,withFinalCheck}=await import('../hwinfo_fixture_output.mjs');
 const {fixtureScratchParent}=await import('../../boot_modes_fixture/harness.mjs');
 return withStandaloneOutputWriter(async (limits,writer)=>{
   const parent=fixtureScratchParent();
   const relative=path.relative(path.resolve(workspace),parent);
   assert(relative&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep),
     'FIXTURE_STORAGE_WORKSPACE_MISMATCH: '+parent);
   // Under the standalone lock, a previous interrupted run may still own files.
   // Never infer ownership from a name or erase a directory from a prior process.
   if(limits){
     const prior=fs.readdirSync(parent).find(name=>/^lc-[a-z0-9]{6}$/i.test(name));
     if(prior)throw Error('FIXTURE_STORAGE_PENDING_SCRATCH: '+path.join(parent,prior));
   }
   // Six letters also trigger the legacy pending-scratch guard. Never adopt a prior slot.
   const out=path.join(parent,'lc-single');
   try {fs.mkdirSync(out);}
   catch(cause){
     if(cause.code==='EEXIST')throw Error('FIXTURE_STORAGE_PENDING_SCRATCH: '+out,{cause});
     throw cause;
   }
   const identity=fs.lstatSync(out,{bigint:true});
   let attempted=false;
   const retire=()=>{
     assert(!attempted&&path.dirname(out)===parent,'Invalid calibration scratch');
     if(!canRetire())throw Error('FIXTURE_STORAGE_CHILD_UNCONFIRMED: '+out);
     attempted=true;
     const usage=checkContents(out);
     const reclaimed=reclaimOwnedFixtureScratch(workspace,out,identity,'calibration scratch');
     if(limits){
       assert(usage.entries<=limits.runEntries,'FIXTURE_STORAGE_RUN_ENTRIES');
       assert(usage.bytes<=limits.runBytes,'FIXTURE_STORAGE_RUN_BYTES');
       const {bavail,bsize}=fs.statfsSync(parent,{bigint:true});
       assert(bavail*bsize>=BigInt(limits.minimumFreeBytes),'FIXTURE_STORAGE_FREE_SPACE');
     }
     return reclaimed;
   };
   const keys=['TMP','TEMP','TMPDIR','ESBUILD_TEMP_DIR','DOTNET_CLI_HOME','NUGET_PACKAGES','NUGET_HTTP_CACHE_PATH'];
   const prior=keys.map(key=>process.env[key]);
   return withFinalCheck(async ()=>{
     for(const key of keys)process.env[key]=key.startsWith('NUGET_')?path.join(out,key):out;
     return run(out,retire,writer);
   },()=>{
     keys.forEach((key,i)=>{if(prior[i]===undefined)delete process.env[key];else process.env[key]=prior[i];});
     if(!attempted)retire();
   });
 },{nativeScratch:true});
}
// This fixed slot is reserved by an exclusive mkdir in the directed Win5
// runner. A stale slot fails closed; a new invocation never claims it.
export function reclaimWin5ForegroundFixtureScratch(workspace, output, identity) {
 const expected=path.resolve(workspace,'Testing/YMCC/Evidence/Build/Sim/Temp/S30-win5rv');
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

// Formal controller jobs own a short, independently verified workspace.
// Standalone invocations default to bounded, automatically reclaimed Sim scratch.
export async function withControllerSignalOutput(root,requested,run){
 const workspace=path.resolve(root,'../../..');
 assert(!path.relative('G:/YeManCC-Work/Mainline/YeManCC-source/YeManCC',root),'Expected sole mainline');
 const owned=path.join(workspace,'Testing/YMCC/Evidence/VC-CaptureReceipt23/t');
 if(requested && /^r-[a-z0-9]{6}\/j[0-9]{2}\/o$/i.test(path.relative(owned,requested).split(path.sep).join('/'))){
  const owner=path.resolve(requested,'../../owner.json');
  assert.equal(path.relative(fs.realpathSync(owner),owner),'');
  const record=JSON.parse(fs.readFileSync(owner,'utf8'));
  assert(record.kind==='controller-signal-evidence-owned-workspace' && record.repository===root &&
    record.root===path.dirname(owner) && record.pid===process.ppid,'Invalid controller fixture workspace owner');
  return run(makeFreshCalibrationFixtureOutput(workspace,requested),true,null);
 }else{
  const {monitorWorkspaceMsvc}=await import('../monitor_workspace_msvc.mjs');
  if(requested!==undefined)return withMotionOutput(workspace,requested,(out,keep)=>run(out,keep,monitorWorkspaceMsvc));
  const {spawnSync}=await import('node:child_process');
  let terminal=true;
  function trackedSpawn(...args){
   assert(terminal,'Prior controller fixture child not confirmed terminal');
   terminal=false;
   const child=spawnSync(...args);
   terminal=Number.isInteger(child.status)&&!child.signal&&!child.error;
   return child;
  }
  return withCalibrationRun(workspace,true,out=>run(out,false,monitorWorkspaceMsvc,trackedSpawn),()=>terminal);
 }
}
