// Actual boot launchOne + quickapp, only in-memory filesystem, process and shell.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {transformSync} from 'esbuild';
import {createOriginalLosslessMemoryOwner} from './fixtures/decky_lossless_memory_owner.mjs';

const boot=fs.readFileSync(new URL('../src/bridge/bootModes.ts',import.meta.url),'utf8');
const first=boot.indexOf('async function launchOne('),last=boot.indexOf('let launchEpoch',first);
assert.ok(first>=0&&last>first);
const code=transformSync(boot.slice(first,last),{loader:'ts',format:'cjs',supported:{'dynamic-import':false}}).code;
const target='C:\\Games\\Game.exe',local='C:\\SOFT\\Lossless.Scaling\\LosslessScaling.exe';
const old=[3,2,0,0],modern=[3,3,0,0];
const sample=n=>'<Settings><!-- <FrameGeneration>LSFG4</FrameGeneration> --><GameProfiles>'+
 '<Profile><Title>Game</Title><Path>'+target+'</Path><AutoScale>true</AutoScale><FrameGeneration>LSFG'+n+'</FrameGeneration><HdrSupport>true</HdrSupport></Profile>'+
 '<Profile><Title>LSFG4</Title><AutoScale>false</AutoScale><FrameGeneration> LSFG'+n+' </FrameGeneration><QueueTarget>0</QueueTarget></Profile>'+
 '<Profile><AutoScale>false</AutoScale><FrameGeneration>NONE</FrameGeneration></Profile></GameProfiles></Settings>';
const before=sample(4),after=sample(3);
function fixture(version,xml=before,mode=''){
 let disk,file,probes=0,dispatches=0,valid=true;
 const f=createOriginalLosslessMemoryOwner({settingsXml:xml,initialRunning:mode==='running',
  initialization({api,files,file:p}){
   disk=files;file=p;
   api.losslessRuntime.fileVersion=async exe=>{
    assert.equal(exe,local);
    if(mode==='cancel')valid=false;
    if(++probes===2&&mode==='changed')return modern;
    return version;
   };
   const write=api.fs.writeTextFileAtomic;
   api.fs.writeTextFileAtomic=async(...args)=>{
    if(mode==='denied')throw Error('backup denied');
    await write(...args);
    if(mode==='race'&&args[0]===file+'.ymccbak')files.set(file,xml+' ');
   };
  }});
 const launchOne=vm.runInNewContext(code+'\nlaunchOne',{
  require:name=>{assert.equal(name,'./quickapp');return f.owner},
  startupCollisionKey:path=>path,startupApps:new WeakMap(),readOnce:fn=>fn(),
  fs:{exists:async()=>true},proc:{findExact:async()=>({found:mode==='running'})},
  shell:{execute:async(path,args,context,power,grant)=>{
   assert.equal(path,local);assert.equal(grant.token,'valid');dispatches++;
   if(version===old)assert.equal(f.readMemoryXml(),after);
   return true;
  }}
 });
 const current=Object.assign(async()=>valid,{bootContext:()=>({}),dispatchCurrent:()=>valid});
 return {...f,dispatches:()=>dispatches,backup:()=>disk.get(file+'.ymccbak'),
  boot:()=>launchOne(local,{pending:[],skipped:[]},current,async()=>{}, {current:()=>valid},{id:'steamscale',token:'valid'})};
}
const a=fixture(old);
await a.boot();
assert.equal(a.dispatches(),1);assert.equal(a.readMemoryXml(),after);assert.equal(a.backup(),before);
await a.boot();assert.equal(a.stats().memoryProfileWrites,1);
console.log('PASS actual boot owner: 3.2, all profiles, verified backup, exact preservation, idempotent');
for(const v of [modern,[3,10,0,1],[4,0,0,0]]){
 const f=fixture(v);await f.boot();
 assert.equal(f.dispatches(),1);assert.equal(f.stats().memoryProfileWrites,0);assert.equal(f.readMemoryXml(),before);
}
for(const mode of ['denied','changed','race','cancel','unknown']){
 const f=fixture(mode==='unknown'?null:old,before,mode);
 await assert.rejects(f.boot());assert.equal(f.dispatches(),0);assert.equal(f.stats().memoryProfileWrites,0);
 assert.equal(f.readMemoryXml(),mode==='race'?before+' ':before);
}
const live=fixture(old,before,'running');
await live.boot();assert.equal(live.dispatches(),0);assert.equal(live.stats().memoryProfileWrites,0);
const safe=fixture(null,after);await safe.boot();assert.equal(safe.dispatches(),1);
console.log('PASS modern, unknown, changed version, concurrent edit, denied backup, cancellation, live instance');
const manual=fixture(old);
assert.equal((await manual.owner.setLosslessScalingEnabled(target,true)).confirmed,true);
assert.equal(manual.readMemoryXml(),after);assert.equal(manual.backup(),before);
console.log('PASS already enabled game reaches compatibility check before actual toggle');

const steam='S:\\Steam\\steamapps\\common\\Lossless Scaling\\LosslessScaling.exe';
const launches=[];
const fallback=createOriginalLosslessMemoryOwner({settingsXml:before,initialization({api,files,file}){
 files.set(steam,'');
 files.set('S:\\Steam\\steamapps\\appmanifest_993090.acf','"appid" "993090" "StateFlags" "4" "installdir" "Lossless Scaling"');
 api.steamInformation={installationRoots:async()=>['S:\\Steam']};
 api.losslessRuntime.fileVersion=async exe=>exe===steam?modern:old;
 const start=api.losslessRuntime.ensureRunning;
 api.losslessRuntime.ensureRunning=async exe=>{
  launches.push(exe);
  if(exe===steam){
   assert.equal(files.get(file),before);
   return {ok:false,started:false,reused:false,pid:0,reason:'create-process-failed'};
  }
  assert.equal(files.get(file),after);
  return start(exe);
 };
}});
assert.equal((await fallback.owner.setLosslessScalingEnabled(target,true)).confirmed,true);
assert.deepEqual(launches,[steam,local]);
console.log('PASS Steam 3.3 launch failure: YMCC 3.2 rechecks shared XML before fallback');
