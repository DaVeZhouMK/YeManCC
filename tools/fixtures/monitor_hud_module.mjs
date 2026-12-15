import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {bootFixtureOutputFile,fixtureOutputDirectory,fixtureScratchParent,importBootMemoryModule} from '../boot_modes_fixture/harness.mjs';
import {withHwinfoFixtureOutput} from './hwinfo_fixture_output.mjs';

const MiB=1024*1024;
const artifacts={
 host:['host-under-test.mjs','HOST-COMPILED-INPUTS.json','HOST-STARTUP-SELFTEST.json','HOST-OPTIONAL-STEAM-SELFTEST.json'],
 carrier:['optional-carrier-under-test.mjs','CARRIER-OFF-BOUNDARIES.json','OPTIONAL-STEAM-CARRIER-SELFTEST.json'],
};

// The audited producer cannot start a second budget query. Its parent already
// holds the writer for both suites. Only the preload binds this exact directory.
let observed;
export function bindHudAuditDirectory(directory){
 assert(!observed,'Duplicate HUD audit binding');
 observed=fixtureOutputDirectory(directory);
}

export async function withHudModule(kind,requested,run){
 const names=artifacts[kind],bundle=names[0],receipt=kind+'-bundle.json';
 const args=process.argv.slice(2),keep=args.includes('--keep-bundle');
 assert(!keep||(requested&&args.indexOf('--keep-bundle')===args.lastIndexOf('--keep-bundle')),'Use --keep-bundle once with explicit HUD output');
 const out=requested===undefined?null:fixtureOutputDirectory(requested);
 if(observed)assert(out&&!path.relative(observed,out)&&!keep,'HUD audit output mismatch');
 const execute=async()=>{
  const expected=new Set([...names,receipt]);
  if(out)for(const name of expected){
   assert(!fs.lstatSync(path.join(out,name),{throwIfNoEntry:false}),'Output artifact already exists: '+name);
  }
  function emitArtifact(name,content){
   assert(expected.delete(name),'Unexpected or duplicate HUD artifact: '+name);
   if(!out)return;
   const limit=name===bundle?16*MiB:MiB;
   assert(Buffer.byteLength(content)<=limit,'FIXTURE_STORAGE_FILE_BYTES: '+name);
   fs.writeFileSync(bootFixtureOutputFile(fixtureOutputDirectory(out),name),content,{flag:'wx'});
  }
  async function loadModule(contents){
   if(keep)emitArtifact(bundle,contents);
   const sha256=createHash('sha256').update(contents).digest('hex');
   emitArtifact(receipt,JSON.stringify({name:bundle,sha256,bytes:contents.byteLength,retained:keep})+'\n');
   return importBootMemoryModule('hud-'+kind,contents);
  }
  const temp=out??fixtureScratchParent();
  const keys=['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'];
  const prior=keys.map(key=>process.env[key]);
  try{
   for(const key of keys)process.env[key]=temp;
   return await run({args:args.filter(arg=>arg!=='--keep-bundle'),loadModule,emitArtifact});
  }finally{
   keys.forEach((key,i)=>{
    if(prior[i]===undefined)delete process.env[key];else process.env[key]=prior[i];
   });
  }
 };
 if(!out||observed)return execute();
 return withHwinfoFixtureOutput(out,'hud-'+kind,execute);
}
