import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {displayOwnerDirectory,fixtureScratchParent,repo} from '../boot_modes_fixture/harness.mjs';
import {checkContents,withHwinfoFixtureOutput} from './hwinfo_fixture_output.mjs';

// Inventory before staging. Reserve at most half of the scratch allowance
// for the two copies so that a private WebView profile has room to start.
const workspace=path.resolve(repo,'../../..');
const limits={runEntries:960,runBytes:512*1024**2};
const [raw,mode]=process.argv.slice(2);
assert(raw&&['storage','probe'].includes(mode)&&process.argv.length===4);
process.chdir(repo);
const source=displayOwnerDirectory(raw);
const scratch=fixtureScratchParent();
const rel=path.relative(source,scratch);
assert(rel==='..'||rel.startsWith('..'+path.sep),'Package contains fixture scratch');
const original=checkContents(source,limits);
// Windows path metadata can omit the volume id. Use the workspace file handle.
const handle=fs.openSync(import.meta.filename,'r');
let volume;
try{volume=fs.fstatSync(handle,{bigint:true}).dev;}finally{fs.closeSync(handle);}
for(const name of ['CustomSteamLibrary.exe','SteamArtworkLab.exe','workspace-ui/index.html','package-manifest.json']){
 assert(fs.lstatSync(path.join(source,name)).isFile(),'Incomplete health package');
}
const free=fs.statfsSync(workspace,{bigint:true});
assert(free.bavail*free.bsize>22n*1024n**3n,'FIXTURE_STORAGE_FREE_SPACE');

withHwinfoFixtureOutput(null,'standalone-output',(folder,env)=>{
 const root=path.resolve(folder);
 const good=path.join(root,'package'),broken=path.join(root,'broken');
 for(const dir of [good,broken,path.join(root,'data')])fs.mkdirSync(dir);
 let entries=1,bytes=0;
 function copyTree(dir,targets){
  displayOwnerDirectory(dir);
  const handle=fs.opendirSync(dir);
  try{
   for(let item;(item=handle.readSync());){
    const file=path.join(dir,item.name),info=fs.lstatSync(file);
    assert(!info.isSymbolicLink()&&!path.relative(file,fs.realpathSync.native(file)));
    assert(++entries<=limits.runEntries);
    const destinations=(dir===source&&item.name.toLowerCase()==='workspace-ui'?[good]:targets).map(d=>path.join(d,item.name));
    if(info.isDirectory()){
     destinations.forEach(d=>fs.mkdirSync(d));
     copyTree(file,destinations);
    }else{
     assert(info.isFile()&&info.nlink===1&&(bytes+=info.size)<=limits.runBytes);
     const input=fs.openSync(file,'r');
     try{
      const current=fs.fstatSync(input,{bigint:true}),before=fs.lstatSync(file,{bigint:true});
      assert(current.dev===volume&&current.ino===before.ino&&current.birthtimeNs===before.birthtimeNs);
      assert(current.size===BigInt(info.size)&&current.nlink===1n&&current.mtimeNs===before.mtimeNs);
      const block=Buffer.allocUnsafe(Math.min(info.size,1024**2));
      for(const dest of destinations){
       const output=fs.openSync(dest,'wx');
       try{
        for(let offset=0;offset<info.size;){
         const count=fs.readSync(input,block,0,Math.min(block.length,info.size-offset),offset);
         assert(count>0&&fs.writeSync(output,block,0,count)===count);
         offset+=count;
        }
       }finally{fs.closeSync(output);}
      }
      const last=fs.fstatSync(input,{bigint:true});
      assert(last.size===current.size&&last.mtimeNs===current.mtimeNs);
     }finally{fs.closeSync(input);}
    }
   }
  }finally{handle.closeSync();}
 }
 copyTree(source,[good,broken]);
 assert(bytes===original.bytes&&entries===original.entries);
 assert.deepEqual(checkContents(good,limits),original);
 assert(!fs.existsSync(path.join(broken,'workspace-ui')));
 const usage=checkContents(root,{runEntries:2048,runBytes:1024**3});
 if(mode==='storage'){
  console.log(JSON.stringify({packageFiles:original.files,stagedBytes:usage.bytes,probeExecuted:false}));
  return;
 }
 const pwsh=path.join(workspace,'Environment/Toolchains/PowerShell/7.4.6/pwsh.exe');
 const result=spawnSync(pwsh,['-NoProfile','-NonInteractive','-File',
  path.join(repo,'tools/custom_steam_library_health_selftest.ps1'),'-PackageRoot',good,'-RunStagedProbe'],{
  cwd:repo,windowsHide:true,stdio:'inherit',env:{...env,YMCC_HEALTH_SCRATCH:root,
   YEMAN_STEAM_BIG_PICTURE_DATA_ROOT:path.join(root,'data'),PSModuleAnalysisCachePath:'NUL',POWERSHELL_TELEMETRY_OPTOUT:'1'}
 });
 if(result.error)throw result.error;
 assert.equal(result.status,0,'Staged health probe failed');
});
