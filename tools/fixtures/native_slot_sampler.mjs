import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {Worker,workerData,isMainThread,parentPort} from 'node:worker_threads';

// Logical lengths are not reclaimable disk credits. An open reader may keep
// a retired generation allocated while a replacement consumes a full slot.
// Allow for partial final blocks without redefining the logical byte limit.
function requireSlotReserve(slot,limits,statfs){
 const {bavail,bsize}=statfs(slot,{bigint:true});
 assert(typeof bsize==='bigint'&&bsize>0n&&typeof bavail==='bigint'&&bavail>=0n,
        'RECORD_STORAGE_RESERVE');
 const rounding=BigInt(limits.runEntries)*(bsize-1n);
 assert(bavail*bsize>=20n*1024n**3n+BigInt(limits.runBytes)+rounding,'RECORD_STORAGE_RESERVE');
}

// Child compilers rename and retire intermediates while the worker walks.
// Retry complete scans only for missing descendants, never a missing slot,
// a redirect, an access refusal or a storage-limit failure.
export function sampleNativeSlot(slot,limits,inspect,boundary,vanished,statfs=fs.statfsSync){
 requireSlotReserve(slot,limits,statfs);
 for(let attempt=0;;attempt++){
  let usage;
  try{usage=inspect(slot,limits);}
  catch(error){
   if(boundary||error.code!=='ENOENT'||!error.path||!path.isAbsolute(error.path))throw error;
   const rel=path.relative(slot,error.path);
   if(!rel||rel==='..'||rel.startsWith('..'+path.sep)||path.isAbsolute(rel))throw error;
   vanished();
   if(attempt<2)continue;
   // Recheck even if no complete scan was possible.
   requireSlotReserve(slot,limits,statfs);
   return null;
  }
  requireSlotReserve(slot,limits,statfs);
  return usage;
 }
}
// A valid-looking replacement is not the slot admitted by the parent.
function slotIdentity(slot){
 const stat=fs.lstatSync(slot,{bigint:true});
 assert(stat.isDirectory()&&!stat.isSymbolicLink()&&!path.relative(slot,fs.realpathSync.native(slot)),
        'RETURN_SLOT_REPLACED');
 return [stat.dev,stat.ino,stat.birthtimeNs];
}
function verifySlot(slot,owner){
 const current=slotIdentity(slot);
 assert(owner.every((value,i)=>value===current[i]),'RETURN_SLOT_REPLACED');
}

// A separate thread can observe the slot even while spawnSync blocks JS.
// A sampled breach stays latched; never interrupt a process tree by PID.
if(!isMainThread&&workerData?.kind==='ymcc-native-slot-storage'){
 const {slot,state,limits,owner}=workerData;
 const {checkContents}=await import('./hwinfo_fixture_output.mjs');
 let consecutiveMisses=0;
 const sample=(boundary=false)=>{
  try{
   verifySlot(slot,owner);
   const usage=sampleNativeSlot(slot,limits,checkContents,boundary,()=>Atomics.add(state,4,1));
   verifySlot(slot,owner);
   if(!usage){
    if(++consecutiveMisses<=8)return true;
    throw Error('Repeated disappearance during slot scan');
   }
   const {bytes,entries}=usage;
   consecutiveMisses=0;
   Atomics.add(state,1,1);
   Atomics.store(state,2,Math.max(bytes,Atomics.load(state,2)));
   Atomics.store(state,3,Math.max(entries,Atomics.load(state,3)));
   return true;
  }catch(error){
   const reasons=['FIXTURE_STORAGE_RUN_BYTES','FIXTURE_STORAGE_RUN_ENTRIES','RECORD_STORAGE_RESERVE'];
   // Publish bounded diagnostic bytes before the flag; the owner may be in spawnSync.
   const detail=String(error.message).replaceAll(slot,'<slot>').replace(/[\x00-\x1f]/g,' ');
   Buffer.from(state.buffer,20).write(detail,0,511,'utf8');
   Atomics.store(state,0,reasons.indexOf(error.message)+2);
   return false;
  }
 };
 parentPort.once('message',()=>{
  clearInterval(timer);
  if(!Atomics.load(state,0))sample(true);
 });
 const timer=setInterval(()=>{if(!sample())clearInterval(timer);},250);
 if(!sample(true))clearInterval(timer);
 parentPort.postMessage('ready');
}

export async function withNativeSlotSampler(slot,action,limits={runBytes:512*1024**2,runEntries:2048}){
 let owner;
 try{owner=slotIdentity(slot);}
 catch(error){throw Error('RETURN_SAMPLER_SCAN: '+error.message,{cause:error});}
 const state=new Int32Array(new SharedArrayBuffer(20+512));
 const worker=new Worker(new URL(import.meta.url),{workerData:{kind:'ymcc-native-slot-storage',slot,state,limits,owner},execArgv:[]});
 let failure,stopping=false;
 const done=new Promise(resolve=>worker.once('exit',code=>{
  if(!stopping||code!==0)failure??=Error('RETURN_SAMPLER_EXIT:'+code);
  resolve();
 }));
 const ready=new Promise((resolve,reject)=>{
  worker.once('message',resolve);
  worker.once('error',error=>{failure=error;reject(error);});
  worker.once('exit',()=>reject(failure??Error('RETURN_SAMPLER_START')));
 });
 const check=()=>{
  if(failure)throw failure;
  const code=Atomics.load(state,0);
  if(code===1)throw Error('RETURN_SAMPLER_SCAN: '+Buffer.from(state.buffer,20).toString('utf8').split('\0')[0]);
  if(code)throw Error(['','RETURN_SAMPLER_SCAN','FIXTURE_STORAGE_RUN_BYTES','FIXTURE_STORAGE_RUN_ENTRIES','RECORD_STORAGE_RESERVE'][code]);
  verifySlot(slot,owner);
 };
 const summary=()=>({checks:Atomics.load(state,1),maxBytes:Atomics.load(state,2),maxEntries:Atomics.load(state,3),vanished:Atomics.load(state,4)});
 let failed=false,primary;
 try{
  await ready;
  check();
  await action(check,summary);
 }catch(error){
  failed=true;primary=error;
 }finally{
  stopping=true;
  worker.postMessage('stop');
  await done;
 }
 try{check();}catch(error){
  if(failed&&primary!==error&&primary?.message!==error.message)
   throw new AggregateError([primary,error],'Native fixture and storage check failed: '+error.message,{cause:primary});
  if(!failed)throw error;
 }
 if(failed)throw primary;
 return summary();
}
// The managed launcher can grant a larger budget than this shared native slot.
// Check the entire slot (including sibling outputs) before each subprocess.
export function nativeSlotCheckpoint(slot,inspect,statfs=fs.statfsSync,limits={runBytes:512*1024**2,runEntries:2048}){
 let checks=0,maxBytes=0,maxEntries=0;
 function check(){
  const {bytes,entries}=inspect(slot,limits);
  requireSlotReserve(slot,limits,statfs);
  checks++;
  maxBytes=Math.max(maxBytes,bytes);
  maxEntries=Math.max(maxEntries,entries);
 }
 return {check,summary:()=>({checks,maxBytes,maxEntries})};
}

// Shared byte ceiling across compiler, writer and reader, not per process.
export function nativeSlotLog(file){
 const limit=1024**2;
 const written=createHash('sha256');
 let bytes=0,identity,overflow=false;
 return text=>{
  if(overflow)return false;
  assert.equal(typeof text,'string');
  const data=Buffer.allocUnsafe(Math.min(Buffer.byteLength(text),limit-bytes));
  const encoded=new TextEncoder().encodeInto(text,data);
  const part=data.subarray(0,encoded.written);
  overflow=encoded.read!==text.length;
  if(part.length){
   if(identity){
    const entry=fs.lstatSync(file);
    assert(entry.isFile()&&!entry.isSymbolicLink()&&entry.nlink===1,'Native log redirected');
   }
   const fd=fs.openSync(file,identity?'r+':'wx');
   try{
    const stat=fs.fstatSync(fd,{bigint:true});
    identity??=stat;
    assert(stat.isFile()&&stat.nlink===1n&&stat.dev===identity.dev&&stat.ino===identity.ino&&
           stat.birthtimeNs===identity.birthtimeNs&&stat.size===BigInt(bytes),'Native log changed');
    if(bytes){
     const previous=createHash('sha256'),chunk=Buffer.allocUnsafe(Math.min(bytes,65536));
     for(let pos=0;pos<bytes;){
      const n=fs.readSync(fd,chunk,0,Math.min(bytes-pos,chunk.length),pos);
      assert(n>0,'Native log changed');
      previous.update(chunk.subarray(0,n));pos+=n;
     }
     assert.equal(previous.digest('hex'),written.copy().digest('hex'),'Native log changed');
    }
    assert.equal(fs.writeSync(fd,part,0,part.length,bytes),part.length,'Short native log write');
    written.update(part);bytes+=part.length;
   }finally{fs.closeSync(fd);}
  }
  return !overflow;
 };
}

export function nativeSlotReceipt(file){
 const entry=fs.lstatSync(file,{bigint:true});
 assert(entry.isFile()&&!entry.isSymbolicLink()&&entry.nlink===1n,'Invalid native receipt');
 const fd=fs.openSync(file,'r');
 try{
  const before=fs.fstatSync(fd,{bigint:true});
  const unchanged=stat=>{
   for(const key of ['ino','birthtimeNs','mtimeNs','ctimeNs','size','nlink'])
    assert.equal(stat[key],before[key],'Native receipt changed');
  };
  unchanged(entry);
  assert(before.size>0n&&before.size<=256n*1024n,'Invalid native receipt size');
  const data=Buffer.alloc(Number(before.size));
  for(let offset=0;offset<data.length;){
   const n=fs.readSync(fd,data,offset,data.length-offset,offset);
   assert(n>0,'Short native receipt');
   offset+=n;
  }
  unchanged(fs.fstatSync(fd,{bigint:true}));
  unchanged(fs.lstatSync(file,{bigint:true}));
  return JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(data));
 }finally{fs.closeSync(fd);}
}
