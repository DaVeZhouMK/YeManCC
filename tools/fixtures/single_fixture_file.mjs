import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {monitorMemoryTemp,resolveHwinfoOutput,withStandaloneOutputWriter} from './hwinfo_fixture_output.mjs';
import {bootFixtureOutputFile} from '../boot_modes_fixture/harness.mjs';

export async function singleFixtureFile(run,{required=false,extension='.json'}={}){
 const args=process.argv.slice(2);
 const usage='Usage: node tools/'+path.basename(process.argv[1])+' '+(required?'absolute-fresh'+extension:'[absolute-fresh'+extension+']');
 if(args.length===1&&args[0]==='--help'){console.log(usage);return;}
 assert(args.length===1||(!required&&!args.length),usage);
 let report;
 if(args.length){
  assert(path.isAbsolute(args[0])&&path.extname(args[0]).toLowerCase()===extension,usage);
  report=resolveHwinfoOutput(args[0]);
 }
 function verify(){
  const folder=path.dirname(report);
  assert.equal(bootFixtureOutputFile(folder,path.basename(report)),report);
  assert(!fs.existsSync(report),'Report already exists');
  assert(fs.statSync(folder).isDirectory(),'Missing report folder');
 }
 const execute=async()=>{
  if(report)verify();
  const keys=['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'];
  const previous=keys.map(k=>process.env[k]);
  try{
   const temp=monitorMemoryTemp();
   for(const k of keys)process.env[k]=temp;
   let written=false;
   const save=data=>{
    if(!report)return;
    assert(!written&&typeof data==='string'&&Buffer.byteLength(data)<=1024**2,'Invalid fixture output');
    verify();
    publish(report,data,verify);
    written=true;
   };
   await run(save);
   if(report)assert(written,'Missing fixture output');
  }finally{
   keys.forEach((key,i)=>{if(previous[i]===undefined)delete process.env[key];else process.env[key]=previous[i];});
  }
 };
 return report?withStandaloneOutputWriter(execute,{nativeScratch:true}):execute();
}

// A single pending name per destination bounds leftovers after abrupt exit.
// A hard link publishes a complete file without replacing a competing writer.
function publish(report,data,verify){
 const folder=path.dirname(report);
 const token=createHash('sha256').update(path.basename(report).toLowerCase()).digest('hex').slice(0,24);
 const stage=bootFixtureOutputFile(folder,'pending-'+token+'.part');
 const fd=fs.openSync(stage,'wx+');
 let identity;
 function checkStage(){
  const info=fs.lstatSync(stage,{bigint:true});
  // Windows path lstat can report dev=0. Compare volume IDs via handles.
  assert(info.isFile()&&!info.isSymbolicLink()&&info.ino===identity.ino&&
   info.birthtimeNs===identity.birthtimeNs,'Pending fixture file replaced');
  const probe=fs.openSync(stage,'r');
  try{
   const actual=fs.fstatSync(probe,{bigint:true});
   assert(actual.dev===identity.dev&&actual.ino===identity.ino,'Pending fixture identity changed');
   return actual;
  }finally{fs.closeSync(probe);}
 }
 try{
  identity=fs.fstatSync(fd,{bigint:true});
  const bytes=Buffer.from(data);
  fs.writeFileSync(fd,bytes);
  fs.fsyncSync(fd);
  const saved=Buffer.alloc(bytes.length);
  assert.equal(fs.readSync(fd,saved,0,saved.length,0),bytes.length);
  assert(saved.equals(bytes),'Fixture output readback mismatch');
  verify();
  const info=checkStage();
  assert(info.nlink===1n&&info.size===BigInt(bytes.length),'Pending fixture file changed');
  fs.linkSync(stage,report);
 }finally{
  try{fs.closeSync(fd);}finally{
   if(identity){checkStage();fs.unlinkSync(stage);}
  }
 }
}

// For fixture owners already holding a storage reservation.
export function publishFreshFixtureReport(directory,name,data){
 const folder=resolveHwinfoOutput(directory);
 assert(typeof data==='string'&&Buffer.byteLength(data)<=16*1024**2,'Invalid fixture report size');
 const report=bootFixtureOutputFile(folder,name);
 const verify=()=>{
  assert.equal(bootFixtureOutputFile(folder,name),report);
  assert(!fs.existsSync(report),'Report already exists');
 };
 verify();
 publish(report,data,verify);
 assert.equal(fs.readFileSync(bootFixtureOutputFile(folder,name),'utf8'),data,'Published fixture report changed');
}
