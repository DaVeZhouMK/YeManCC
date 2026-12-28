import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {withNativeSlotSampler as withReturnSampler,nativeSlotCheckpoint as returnStorageCheckpoint} from './native_slot_sampler.mjs';
export {withReturnSampler,returnStorageCheckpoint};
function validBirth(value){
 return typeof value==='string'&&/^[1-9]\d{0,19}$/.test(value)&&BigInt(value)<=0xffffffffffffffffn;
}
function verifySessionChildren(report){
 const seen=new Set();
 assert(Number.isSafeInteger(report?.ownedFixtureProcesses)&&report.ownedFixtureProcesses>=0&&
   report.terminalFixtureProcesses===report.ownedFixtureProcesses,'SESSION_CHILD_UNCONFIRMED');
 const rows=report.terminalRows;
 assert(Array.isArray(rows)&&rows.length===report.ownedFixtureProcesses,'SESSION_CHILD_UNCONFIRMED');
 for(let i=0;i<rows.length;i++){
  const row=rows[i];
  assert(row?.ordinal===i+1&&Number.isInteger(row.pid)&&row.pid>0&&row.pid<=0xffffffff&&
   Number.isInteger(row.exitCode)&&row.exitCode>=0&&row.exitCode<=0xffffffff&&
   typeof row.forcedCleanup==='boolean'&&validBirth(row.birth100ns)&&
   row.pid!==report.fixturePid,'SESSION_CHILD_UNCONFIRMED');
  const key=row.pid+':'+row.birth100ns;
  assert(!seen.has(key),'SESSION_CHILD_UNCONFIRMED');
  seen.add(key);
 }
}

export function verifyManagedPeers(report){
 const rows=report?.cases?.[0]?.claimedManagedOffers;
 assert(Array.isArray(report?.cases)&&report.cases.length===1&&report.caseCount===1&&
   Array.isArray(rows)&&rows.length===3,'COLD_RETURN_PEERS_UNCONFIRMED');
 const seen=new Set();
 for(let i=0;i<3;i++){
  const row=rows[i],peer=row?.terminalPeer;
  assert(row?.epoch===i+1&&row.realPeerExit===true&&peer?.requestEpoch===row.epoch&&
   peer.exitCode===0&&Number.isInteger(peer.pid)&&peer.pid>0&&peer.pid<=0xffffffff&&
   validBirth(peer.birth100ns),'COLD_RETURN_PEERS_UNCONFIRMED');
  const key=peer.pid+':'+peer.birth100ns;
  assert(!seen.has(key),'COLD_RETURN_PEERS_UNCONFIRMED');
  seen.add(key);
 }
}
// Timeout before launch owns no process. Once launch is attempted, neither
// another launch nor scratch recycling is safe until terminal evidence arrives.
function verifyProcessExits(report,pid){
 const rows=report?.terminalRows;
 const code='RETURN_PROCESS_UNCONFIRMED';
 assert(Number.isInteger(pid)&&pid>0&&pid<=0xffffffff&&report?.fixturePid===pid&&
        Array.isArray(rows)&&rows.length===3,code);
 const seen=new Set();
 for(const [i,role] of ['parent','worker','child'].entries()){
  const row=rows[i];
  assert(row?.role===role&&Number.isInteger(row.pid)&&row.pid>0&&row.pid<=0xffffffff&&
         row.pid!==pid&&validBirth(row.birth100ns)&&row.exitCode===(i===0?0:17),code);
  const key=row.pid+':'+row.birth100ns;
  assert(!seen.has(key),code);
  seen.add(key);
 }
}
export function returnLaunchGate(limit,launch=spawnSync,beforeLaunch=()=>{}){
 let launchedPid,phase='idle',remaining=8*1024**2,overflow=false;
 function requireBudget(){assert(!overflow,'RECORD_CHILD_OUTPUT_LIMIT');}
 function run(exe,argv,options,sessionTree=false){
  assert(phase==='idle','RECORD_CHILD_UNCONFIRMED');
  requireBudget();
  beforeLaunch();
  const timeout=Math.min(options.timeout,limit-Date.now());
  assert(timeout>0,'RECORD_DEADLINE_EXHAUSTED');
  phase='pending';
  const result=launch(exe,argv,{...options,timeout});
  if(result.error||result.signal||!Number.isInteger(result.status))
   throw result.error??Error('RECORD_CHILD_UNCONFIRMED');
  launchedPid=result.pid;
  phase=sessionTree==='process'?'awaiting-process':sessionTree==='managed'?'awaiting-managed':sessionTree?'awaiting-report':'idle';
  // The callers persist both streams. Bound their combined UTF-8 footprint
  // before any log write, even when the compiler accepts a larger buffer.
  const size=Buffer.byteLength(result.stdout??'')+Buffer.byteLength(result.stderr??'');
  if(size>1024**2||size>remaining){
   overflow=true;
   if(phase==='idle')requireBudget();
   // A session still needs its independent terminal JSON before the slot
   // can be retired. No captured bytes are forwarded; confirm always fails.
   return {...result,stdout:'',stderr:'',output:[],outputLimitExceeded:true};
  }
  remaining-=size;
  return result;
 }
 function confirm(report){
  if(phase==='awaiting-process'){verifyProcessExits(report,launchedPid);phase='idle';requireBudget();return;}
  if(phase==='awaiting-managed'){verifyManagedPeers(report);phase='idle';requireBudget();return;}
  assert(phase==='awaiting-report','SESSION_REPORT_OUT_OF_ORDER');
  verifySessionChildren(report);
  phase='idle';
  requireBudget();
 }
 return {run,confirm,retainScratch:()=>phase!=='idle'};
}
export async function runReturnReplay(repo,args,session,execute){
const transient=args[0]==='--workspace-msvc';
const inherited=process.env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS;
const limit=inherited===undefined?Infinity:Number(inherited);
assert(inherited===undefined||(/^[1-9]\d*$/.test(inherited)&&Number.isSafeInteger(limit)),'RECORD_DEADLINE_INVALID');
assert(Date.now()<limit,'RECORD_DEADLINE_EXHAUSTED');
if(transient){
 assert(args.length===1||(!session&&args.length===2&&args[1]==='--storm'),'RECORD_OFFLINE_ARGUMENTS');
 const {withHwinfoFixtureOutput,checkContents}=await import('./hwinfo_fixture_output.mjs');
 const {workspaceMsvcRoot}=await import('./monitor_workspace_msvc.mjs');
 let gate;
 const retirement=returnRetirementGuard();
 await withHwinfoFixtureOutput(null,'cold-return',async(directory,_env,measure)=>{
  const slot=path.resolve(directory);
  const storage=returnStorageCheckpoint(slot,checkContents);
  const during=await withReturnSampler(slot,async checkSampler=>{
  gate=returnLaunchGate(limit,spawnSync,()=>{storage.check();checkSampler();});
  args.splice(0,1,'--out',path.join(slot,'r'),'--toolchain',workspaceMsvcRoot());
  await execute(gate.run,gate.confirm,retirement.checkpoint(()=>{
   assert(!gate.retainScratch(),'RECORD_CHILD_UNCONFIRMED');
   storage.check();checkSampler();
  }));
  assert(!gate.retainScratch(),'RECORD_CHILD_UNCONFIRMED');
  storage.check();
  });
  console.log(JSON.stringify({transientFootprint:measure(args[1]),storageSamples:storage.summary(),during}));
 },{retainScratch:()=>Boolean(gate?.retainScratch())||retirement.retainScratch()});
 }else{
 // Captured-toolchain runs retain their evidence. Never create or retire a
 // directory here; the producer validates its inputs before creating it.
 const {checkContents}=await import('./hwinfo_fixture_output.mjs');
 const {displayOwnerDirectory}=await import('../boot_modes_fixture/harness.mjs');
 let storage,slot,owner;
 const checkpoint=()=>{
  const out=displayOwnerDirectory(args[1]);
  const current=fs.lstatSync(out,{bigint:true});
  if(!storage){
   slot=out;owner=current;
   storage=returnStorageCheckpoint(out,checkContents);
  }
  assert(slot===out&&owner.dev===current.dev&&owner.ino===current.ino&&
         owner.birthtimeNs===current.birthtimeNs,'RECORD_OUTPUT_REPLACED');
  storage.check();
 };
 const gate=returnLaunchGate(limit,spawnSync,checkpoint);
 await execute(gate.run,gate.confirm);
 assert(!gate.retainScratch(),'RECORD_CHILD_UNCONFIRMED');
 checkpoint();
 }
}
// Check the actual bytes to be staged before opening the destination. Never
// let a growing source turn a preflight stat into an unlimited copy.
const returnWorkspace=path.resolve('G:/YeManCC-Work');
function sourceBytes(file,limit){
 const rel=path.relative(returnWorkspace,file);
 assert(path.isAbsolute(file)&&rel&&!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep),
        'RETURN_SOURCE_OUTSIDE_WORKSPACE');
 const entry=fs.lstatSync(file,{bigint:true});
 assert(entry.isFile()&&!entry.isSymbolicLink()&&!path.relative(file,fs.realpathSync.native(file)),
        'RETURN_SOURCE_REDIRECTED');
 const fd=fs.openSync(file,'r');
 try{
  const before=fs.fstatSync(fd,{bigint:true});
  assert(before.ino===entry.ino&&before.isFile()&&before.size===entry.size,'RETURN_SOURCE_CHANGED');
  assert(before.size<=BigInt(limit),'RETURN_SOURCE_LIMIT');
  const data=Buffer.alloc(Number(before.size));
  for(let offset=0;offset<data.length;){
   const n=fs.readSync(fd,data,offset,data.length-offset,null);
   assert(n>0,'RETURN_SOURCE_TRUNCATED');
   offset+=n;
  }
  const after=fs.fstatSync(fd,{bigint:true});
  for(const key of ['dev','ino','size','mtimeNs','ctimeNs'])assert.equal(after[key],before[key],'RETURN_SOURCE_CHANGED');
  return data;
 }finally{fs.closeSync(fd);}
}
const sourceLimit=16*1024**2;
const sourceDigest=data=>crypto.createHash('sha256').update(data).digest('hex');
export const returnSourceHash=file=>sourceDigest(sourceBytes(file,sourceLimit));
export function returnProjectionSource(file){
 const data=sourceBytes(file,sourceLimit);
 return {path:file,sha256:sourceDigest(data),text:new TextDecoder('utf-8',{fatal:true}).decode(data)};
}
export function returnSourceCopier(out,budget=128*1024**2){
 assert(Number.isSafeInteger(budget)&&budget>0&&budget<=128*1024**2,'RETURN_SOURCE_BUDGET');
 const base=path.relative(returnWorkspace,out);
 assert(path.isAbsolute(out)&&base&&!path.isAbsolute(base)&&base!=='..'&&!base.startsWith('..'+path.sep),
        'RETURN_COPY_ROOT');
 return (file,target,expected)=>{
  const rel=path.relative(out,target),parent=path.dirname(target);
  assert(path.isAbsolute(target)&&rel&&!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)&&
         !path.relative(parent,fs.realpathSync.native(parent)),'RETURN_COPY_DESTINATION');
  const data=sourceBytes(file,Math.min(sourceLimit,budget));
  const sha=sourceDigest(data);
  if(expected!==undefined)assert.equal(sha,expected,'RETURN_SOURCE_DRIFT');
  const {bavail,bsize}=fs.statfsSync(parent,{bigint:true});
  assert(bavail*bsize>=20n*1024n**3n+BigInt(data.length),'RECORD_STORAGE_RESERVE');
  const fd=fs.openSync(target,'wx');
  budget-=data.length;
  try{
   fs.writeFileSync(fd,data);
   assert.equal(fs.fstatSync(fd).size,data.length,'RETURN_COPY_SHORT_WRITE');
  }finally{fs.closeSync(fd);}
  assert.equal(returnSourceHash(target),sha,'RETURN_COPY_DRIFT');
  return sha;
 };
}

const receiptLimit=4*1024**2;
export function readReturnJson(file){
 const limit=path.basename(file)==='toolchain-manifest.json'?32*1024**2:receiptLimit;
 const entry=fs.lstatSync(file,{bigint:true});
 assert(entry.isFile()&&!entry.isSymbolicLink()&&entry.nlink===1n,'RECORD_JSON_TYPE');
 const fd=fs.openSync(file,'r');
 try{
  const before=fs.fstatSync(fd,{bigint:true});
  assert(before.ino===entry.ino&&before.isFile()&&before.nlink===1n,'RECORD_JSON_CHANGED');
  assert(before.size>0n&&before.size<=BigInt(limit),'RECORD_JSON_SIZE');
  const data=Buffer.alloc(Number(before.size));
  for(let offset=0;offset<data.length;){
   const n=fs.readSync(fd,data,offset,data.length-offset,null);
   assert(n>0,'RECORD_JSON_TRUNCATED');
   offset+=n;
  }
  const after=fs.fstatSync(fd,{bigint:true});
  for(const key of ['dev','ino','size','mtimeNs','ctimeNs'])assert.equal(after[key],before[key],'RECORD_JSON_CHANGED');
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data));
 }finally{fs.closeSync(fd);}
}
function writeReturnEvidence(file,data,limit,reason){
 const rel=path.relative(returnWorkspace,file),parent=path.dirname(file);
 assert(path.isAbsolute(file)&&rel&&!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)&&
        !/[:<>|?*]/.test(rel)&&!path.relative(parent,fs.realpathSync.native(parent)),'RECORD_OUTPUT_PATH');
 const size=Buffer.byteLength(data);
 assert(size<=limit,reason);
 const disk=fs.statfsSync(parent,{bigint:true});
 assert(disk.bavail*disk.bsize>=20n*1024n**3n+BigInt(size),'RECORD_STORAGE_RESERVE');
 const fd=fs.openSync(file,'wx');
 try{
  fs.writeFileSync(fd,data);
  assert.equal(fs.fstatSync(fd).size,size,'RECORD_OUTPUT_SHORT_WRITE');
 }finally{fs.closeSync(fd);}
}
export function saveReturnLog(file,text){
 assert(typeof text==='string'&&path.extname(file)==='.log','RECORD_LOG_TYPE');
 writeReturnEvidence(file,text,1024**2,'RECORD_CHILD_OUTPUT_LIMIT');
}
export function saveReturnJson(file,value){
 writeReturnEvidence(file,JSON.stringify(value,null,2)+'\n',receiptLimit,'RECORD_JSON_SIZE');
}
const buffer=Buffer.allocUnsafe(256*1024);
export function returnFileIdentity(file){
 const rel=path.relative(returnWorkspace,file);
 assert(path.isAbsolute(file)&&rel&&!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep),
        'RETURN_INPUT_OUTSIDE_WORKSPACE');
 const entry=fs.lstatSync(file,{bigint:true});
 assert(entry.isFile()&&!entry.isSymbolicLink()&&!path.relative(file,fs.realpathSync.native(file)),
        'RETURN_INPUT_REDIRECTED');
 const fd=fs.openSync(file,'r');
 try{
  const initial=fs.fstatSync(fd,{bigint:true});
  assert(initial.ino===entry.ino&&initial.size===entry.size,'LEAF_INPUT_CHANGED');
  assert(initial.isFile()&&initial.size<=128n*1024n**2n,'LEAF_INPUT_SIZE');
  const digest=crypto.createHash('sha256');
  for(let left=Number(initial.size);left;){
   const n=fs.readSync(fd,buffer,0,Math.min(left,buffer.length),null);
   assert(n>0,'LEAF_INPUT_TRUNCATED');
   digest.update(buffer.subarray(0,n));left-=n;
  }
  const final=fs.fstatSync(fd,{bigint:true});
  for(const key of ['dev','ino','size','mtimeNs','ctimeNs'])assert.equal(initial[key],final[key],'LEAF_INPUT_CHANGED');
  return {path:file,sha256:digest.digest('hex'),bytes:Number(initial.size)};
 }finally{fs.closeSync(fd);}
}
export const returnFileHash=file=>returnFileIdentity(file).sha256;
const sha=returnFileHash,json=readReturnJson;
export async function prepareReturnReplay(repo,args,transient){
 const limit=Number(process.env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS??Infinity);
const {displayOwnerDirectory}=await import('../boot_modes_fixture/harness.mjs');
const out=displayOwnerDirectory(args[1]),toolchain=displayOwnerDirectory(args[3]);
function checkOutput(){
 for(const base of [repo,toolchain]){
  const rel=path.relative(base,out);
  assert(rel==='..'||rel.startsWith('..'+path.sep),'RECORD_OUTPUT_OVERLAP');
 }
 displayOwnerDirectory(out);
 assert(!fs.lstatSync(out,{throwIfNoEntry:false}),'Existing evidence must never be overwritten');
 const {bavail,bsize}=fs.statfsSync(repo,{bigint:true});
 assert(bavail*bsize>=20n*1024n**3n+512n*1024n**2n,'RECORD_STORAGE_RESERVE');
}
checkOutput();
let env,cl,dump,byTool,inventory;
if(transient){
 const {monitorWorkspaceMsvc,workspaceSdkInventory}=await import('./monitor_workspace_msvc.mjs');
 const sdk=monitorWorkspaceMsvc(path.dirname(out));
 cl=sdk.vc;env=sdk.env;
 const bin=path.dirname(cl);
 dump=path.join(bin,'dumpbin.exe');
 inventory=workspaceSdkInventory(toolchain,[bin,...env.INCLUDE.split(';'),...env.LIB.split(';')],()=>{
  assert(Date.now()<limit,'RECORD_DEADLINE_EXHAUSTED');
 });
 byTool=inventory.files;
 for(const file of [cl,dump,path.join(bin,'link.exe')])assert.equal(inventory.hash(file),byTool.get(file.toLowerCase())?.sha256);
}else{
const capture=json(toolchain+'/build-environment.json'),manifest=json(toolchain+'/toolchain-manifest.json');env={...capture.environment};
for(const k of Object.keys(env))if(/^(CL|_CL_|LINK|_LINK_)$/i.test(k))delete env[k];env.INCLUDE=manifest.roots.filter(r=>r.category==='INCLUDE').map(r=>r.frozen).join(';');env.LIB=manifest.roots.filter(r=>r.category==='LIB').map(r=>r.frozen).join(';');env.LIBPATH=env.LIB;
cl=capture.tools['cl.exe'].paths[0],dump=capture.tools['dumpbin.exe'].paths[0];for(const tool of[cl,dump,capture.tools['link.exe'].paths[0]]){const binding=manifest.tools.find(t=>path.resolve(t.original).toLowerCase()===path.resolve(tool).toLowerCase());assert(binding&&sha(tool)===binding.sha256,'captured compiler/tool identity');}
byTool=new Map(manifest.files.map(f=>[path.resolve(f.frozen).toLowerCase(),f]));
}
// Nothing is created until the toolchain is readable and its identities match.
checkOutput();
fs.mkdirSync(path.dirname(out),{recursive:true});
displayOwnerDirectory(out);
fs.mkdirSync(out);
for(const key of Object.keys(env))if(/^(TEMP|TMP|TMPDIR|ESBUILD_TEMP_DIR)$/i.test(key))delete env[key];
env.TEMP=env.TMP=env.TMPDIR=env.ESBUILD_TEMP_DIR=out;
 return {out,toolchain,cl,dump,env,byTool,inventory};
}
export async function pinReturnReplay(dir,exe,built,inventory,session){
 const byTool=inventory.files;
  const libs=new Set([...((built.stdout??'')+'\n'+(built.stderr??'')).matchAll(/([A-Za-z]:[\\/][^\r\n]*?\.lib)(?=[:\s(]|$)/gi)].map(m=>m[1].trim()));
  assert(libs.size,'Missing link evidence');
  for(const lib of libs)assert.equal(inventory.hash(lib),byTool.get(path.resolve(lib).toLowerCase())?.sha256,'Unbound linker input '+lib);
  const {pinReturnRecordBuild,pinReturnSessionBuild}=await import('./baseline_build_storage.mjs');
  const linked=session?pinReturnSessionBuild(dir):pinReturnRecordBuild(dir);
  assert.equal(linked.executableSha256,sha(exe));
  linked.releaseObject();
 return linked;
}

// One read per observed occurrence. Never reuse a prior variant's digest.
// Share immutable includes only in transient runs. The TU and its fault
// header stay local, so quoted includes cannot silently bypass a mutation.
// Share only dependency leaves below every mutation. Record faults must
// keep the record and store local; a quoted include searches its own folder.
// Explicit private seed names from virtual_target_return_session/fixture.cpp.
// A .json extension or a known prefix alone does not establish ownership.
const sessionSeeds=new Set([
 'bad-binding','clean-release','crash','idempotent','legacy101','legacy103','missing','mixed',
 'new-reservation-fail','other-process','owner-changed-info','owner-directory','owner-hardlink-source',
 'owner-marker-seed','preexisting-empty-owner','probe-after-crash','probe-busy','probe-clean',
 'probe-during-crash','probe-mixed','probe-target','record-directory','record-link-source',
 'record-sharing','same-process','target-only','tombstone','transform-reject',
 'writer-protocol-legacy','writer-protocol-one'
]);
for(const [prefix,labels] of [
 ['creation-crash',['existing','missing']],['creation-busy',['existing','missing']],
 ['creation-reopened',['existing','missing']],['unknown-owner',['0','1','2']],
 ['failure',['write','short-write','flush','rename']],
 ['invalid',['corrupt','foreign','zero-bytes','oversize']],['retryable',['read','short-read']],
 ['unsafe',['owner-reparse','record-reparse','parent-reparse','unknown-file-type']],
 ['owner-no',['write','flush','read','short-read']],
 ['writer-protocol-invalid',['future','float','negative','type']],
 ['writer-protocol-fault',['write','short-write','flush','rename']]
])for(const label of labels)sessionSeeds.add(prefix+'-'+label);

// Only retire this run's empty-at-start private data leaf. Preserve every
// result, diagnostic and compiled input until the enclosing slot is verified.
// Outer slot cleanup must not recursively erase a leaf whose ownership
// check just failed. Latch this independently of child-process completion.
export function returnRetirementGuard(){
 let refused=false;
 const leaves=[];
 return {
  refused:()=>refused,
  retainScratch(){
   if(refused)return true;
   try{
    for(const verify of leaves)verify();
   }catch(error){
    refused=true;
    throw Error('Return scratch changed before slot retirement: '+error.message,{cause:error});
   }
   return false;
  },
  checkpoint:check=>Object.assign(()=>{assert(!refused,'Return cleanup already refused');check();},
                                 {
                                  refuse:()=>{refused=true;},
                                  watch:verify=>{
                                   assert(!refused&&leaves.length<16,'Unexpected return leaf count');
                                   leaves.push(verify);
                                  }
                                 })
 };
}
export function pinReturnFiles(dir,checkpoint,kind){
 const protectedCall=fn=>{
  try{return fn();}
  catch(error){checkpoint?.refuse?.();throw error;}
 };
 const retire=protectedCall(()=>prepareReturnFiles(dir,checkpoint,kind));
 return ()=>protectedCall(retire);
}
function prepareReturnFiles(dir,checkpoint,kind){
 assert(['record','session'].includes(kind)&&typeof checkpoint==='function');
 const root=path.resolve(dir,'files');
 const fixed=path.resolve(returnWorkspace,'Testing/YMCC/Evidence/Build/Sim/Temp/hwinfo-cold-return-single/r');
 assert.equal(path.dirname(path.dirname(root)),fixed);
 const stat=p=>{
  const s=fs.lstatSync(p,{bigint:true});
  assert(!s.isSymbolicLink()&&s.ino>0n&&path.relative(p,fs.realpathSync.native(p))==='');
  return s;
 };
 const initial=stat(root);
 const parent=stat(path.dirname(root));
 const slot=stat(fixed);
 assert(initial.isDirectory()&&!fs.readdirSync(root).length);
 const checkRoot=()=>{
  for(const [dirPath,old] of [[fixed,slot],[path.dirname(root),parent]]){
   const fresh=stat(dirPath);
   assert(fresh.isDirectory()&&fresh.dev===old.dev&&fresh.ino===old.ino&&fresh.birthtimeNs===old.birthtimeNs,'Return scratch parent changed');
  }
  const now=stat(root);
  assert(now.isDirectory()&&now.dev===initial.dev&&now.ino===initial.ino&&now.birthtimeNs===initial.birthtimeNs);
 };
 // The outer slot may finish much later, or a failure may skip the
 // per-variant callback entirely. Recheck every registered leaf then.
 checkpoint.watch?.(()=>{
  checkRoot();
  assert.equal(fs.readdirSync(root).length,0,'Nonempty return leaf: '+path.basename(dir));
 });
 let consumed=false;
 return ()=>{
  assert(!consumed,'Return scratch retirement already attempted');
  consumed=true;
  checkpoint();
  checkRoot();
  const names=fs.readdirSync(root);
  assert(names.length<=256,'Return scratch leaf over budget');
  const entries=names.map(name=>{
   assert(/^[a-zA-Z0-9_-]+\.json(?:\.owner)?$/.test(name),'Unexpected return data leaf: '+name);
   if(kind==='session')assert(name==='record-link.json.owner'||sessionSeeds.has(name.split('.')[0]),'Unexpected session leaf: '+name);
   if(kind==='record')assert(/^(?:record|(?:target-witness-|native-owned-set-)?cross-process|writer-protocol-one|native-set-failed-(?:write|short-write|flush|rename)|storm-(?:target-(?:empty|truncated|wrong-root|duplicate|oversized|future|type|late)|debt-(?:empty|truncated|wrong-root|duplicate|oversized|future|wrong-owner|wrong-type|retry|busy|late)|session-retry|identity|foreign-debt|read-failure|owner-drift))\.json(?:\.owner)?$/.test(name),'Unexpected record leaf: '+name);
   const file=path.join(root,name),s=stat(file);
   if(s.isDirectory()){
    assert(kind==='session'&&['owner-directory.json.owner','record-directory.json'].includes(name)&&!fs.readdirSync(file).length);
   }else assert(s.isFile()&&s.nlink===1n);
   return {file,s};
  });
  for(const {file,s} of entries){
   checkRoot();
   const now=stat(file);
   for(const key of ['dev','ino','birthtimeNs','ctimeNs','size','mode','nlink'])assert.equal(now[key],s[key]);
   if(s.isDirectory())fs.rmdirSync(file);
   else fs.unlinkSync(file);
  }
  checkRoot();
  assert.equal(fs.readdirSync(root).length,0);
  return entries.length;
 };
}

export function returnStoreHeaders(out,transient,copySource,inputs,variants,kind){
 assert(['record','session'].includes(kind));
 const shared=new Map();
 if(transient){
  const dir=path.join(out,'shared');
  const names=['deps/json/json.hpp'];
  if(kind==='session')names.push('native/virtual_target_return_record.h','native/virtual_target_return_store.h');
  for(const variant of variants)if(variant.file){
   assert.equal(variant.file,path.basename(variant.file));
   assert(!names.some(n=>path.basename(n).toLowerCase()===variant.file.toLowerCase()),'mutation overlaps shared header');
  }
  fs.mkdirSync(dir);
  for(const relative of names){
   const source=inputs.find(x=>x.relative===relative);
   const file=path.join(dir,path.basename(relative));
   copySource(source.path,file,source.sha256);
   shared.set(relative,returnFileIdentity(file));
  }
 }
 let calls=0;
 function stage(dir){
  return inputs.filter(x=>!x.relative.endsWith('.mjs')).map(source=>{
   const local=path.join(dir,path.basename(source.path));
   const frozen=shared.get(source.relative);
   if(frozen){
    assert(!fs.existsSync(local),'shadow of immutable header');
    assert.equal(returnSourceHash(frozen.path),source.sha256);
    calls++;
   }else copySource(source.path,local,source.sha256);
   return {path:frozen?.path??local,sha256:source.sha256,original:source.relative};
  });
 }
 function verify(actual,generated){
  if(!transient)return;
  const observed=new Set(actual.map(x=>path.resolve(x.path).toLowerCase()));
  for(const key of generated.keys())assert(observed.has(key),'missing compiler input '+key);
 }
 function finish(){
  assert.equal(calls,shared.size*variants.length);
  let avoidedBytes=0;
  for(const item of shared.values()){
   assert.equal(returnSourceHash(item.path),item.sha256);
   avoidedBytes+=item.bytes*(variants.length-1);
  }
  console.log(JSON.stringify({copiesAvoided:calls-shared.size,avoidedBytes}));
 }
 return {stage,verify,finish,includes:transient?['/I'+path.join(out,'shared')]:[]};
}

export function returnLeafHeaders(out,transient,copySource){
 const dir=path.join(out,'sources');
 const shared=new Set(['native/virtual_target_return_record.h','deps/json/json.hpp']);
 let reusedHeaders=0,avoidedBytes=0;
 function materialize(source,variantDir){
  const local=path.join(variantDir,path.basename(source.path));
  if(!transient||!shared.has(source.relative)){
   copySource(source.snapshot,local,source.sha256);
   return local;
  }
  assert.equal(source.snapshot,path.join(dir,path.basename(source.path)));
  assert(!fs.existsSync(local),'unexpected shadow of frozen header');
  assert.equal(returnSourceHash(source.snapshot),source.sha256,'shared header changed before compile');
  reusedHeaders++;
  avoidedBytes+=source.bytes;
  return source.snapshot;
 }
 function verify(actualInputs,generated){
  if(!transient)return;
  const observed=new Set(actualInputs.map(f=>path.resolve(f.path).toLowerCase()));
  for(const key of generated.keys())assert(observed.has(key),'missing frozen input '+key);
 }
 function finish(sources,variants){
  assert.equal(reusedHeaders,shared.size*variants.length);
  assert(Number.isSafeInteger(avoidedBytes)&&avoidedBytes>0);
  for(const source of sources)assert.equal(returnSourceHash(source.snapshot),source.sha256,'snapshot drift');
  console.log(JSON.stringify({reusedHeaders,avoidedBytes}));
 }
 return {materialize,verify,finish,includes:transient?['/I'+dir]:[]};
}

export function leafInputVerifier(identity,byTool,boundInputs){
 let checks=0,avoidedReads=0,avoidedBytes=0;
 function verify(file,generated){
  const key=path.resolve(file).toLowerCase();
  const source=generated?.get(key),tool=byTool.get(key);
  assert(!(source&&tool),'Overlapping generated and SDK inputs: '+file);
  const binding=source??tool;
  assert(binding,'Unbound leaf input: '+file);
  const item=identity(file);
  assert.equal(item.sha256,binding.sha256,'Changed leaf input: '+file);
  checks++;
  if(tool){
   boundInputs.set(key,item);
   const redundant=generated?1:2;
   avoidedReads+=redundant;
   avoidedBytes+=redundant*item.bytes;
  }
  return item;
 }
 return {verify,summary:()=>({checks,avoidedReads,avoidedBytes})};
}

// Shared setup for offline physical-tree and PnP leaf readers. Explicit
// captures retain all original input-root exclusions and output artifacts.
export async function prepareLeafReplay(repo,args,transient){
const {displayOwnerDirectory}=await import('../boot_modes_fixture/harness.mjs');
const out=displayOwnerDirectory(args[1]),toolchain=displayOwnerDirectory(args[3]);
const inside=(p,r)=>{const rel=path.relative(r,p);return rel===''||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel));};
const identity=returnFileIdentity;
const hash=file=>identity(file).sha256;
const read=readReturnJson,save=saveReturnJson;

let env,cl,dump,byTool,toolInputs,inventory;
if(transient){
  ({env,cl,dump,byTool,inventory}=await prepareReturnReplay(repo,args,true));
  toolInputs=[cl,dump,path.join(path.dirname(cl),'link.exe')].map(identity);
}else{
const capturePath=path.join(toolchain,'build-environment.json'),manifestPath=path.join(toolchain,'toolchain-manifest.json');
const capture=read(capturePath),manifest=read(manifestPath);
toolInputs=[identity(capturePath),identity(manifestPath)];
const protectedRoots=[fs.realpathSync(repo),toolchain,...manifest.roots.map(r=>fs.realpathSync(r.frozen)),
  ...manifest.tools.filter(t=>['cl.exe','link.exe','dumpbin.exe'].includes(t.name)).map(t=>path.dirname(fs.realpathSync(t.original)))];
let existingParent=path.dirname(out);while(!fs.existsSync(existingParent))existingParent=path.dirname(existingParent);
const resolvedOut=path.resolve(fs.realpathSync(existingParent),path.relative(existingParent,out));
assert(!fs.existsSync(out)&&out!==path.parse(out).root&&!protectedRoots.some(r=>inside(resolvedOut,r)),
  'Output must be fresh, private and outside product sources, captured toolchain and tool roots');
env={...capture.environment};
for(const key of Object.keys(env))if(/^(CL|_CL_|LINK|_LINK_)$/i.test(key))delete env[key];
env.INCLUDE=manifest.roots.filter(r=>r.category==='INCLUDE').map(r=>r.frozen).join(';');
env.LIB=manifest.roots.filter(r=>r.category==='LIB').map(r=>r.frozen).join(';');env.LIBPATH=env.LIB;
cl=capture.tools['cl.exe'].paths[0],dump=capture.tools['dumpbin.exe'].paths[0];
for(const file of[cl,dump,capture.tools['link.exe'].paths[0]]){
  const bound=manifest.tools.find(t=>path.resolve(t.original).toLowerCase()===path.resolve(file).toLowerCase());
  assert(bound,'missing captured compiler/tool identity: '+file);
  const observed=identity(file);
  assert.equal(observed.sha256,bound.sha256,'captured compiler/tool identity: '+file);
  toolInputs.push(observed);
}
byTool=new Map(manifest.files.map(f=>[path.resolve(f.frozen).toLowerCase(),f]));
  for(const key of Object.keys(env))if(/^(TEMP|TMP|TMPDIR|ESBUILD_TEMP_DIR)$/i.test(key))delete env[key];
  env.TEMP=env.TMP=env.TMPDIR=env.ESBUILD_TEMP_DIR=out;
  const {bavail,bsize}=fs.statfsSync(repo,{bigint:true});
  assert(bavail*bsize>=20n*1024n**3n+512n*1024n**2n,'RECORD_STORAGE_RESERVE');
  fs.mkdirSync(path.dirname(out),{recursive:true});
  displayOwnerDirectory(out);
  fs.mkdirSync(out);
}
return {out,toolchain,env,cl,dump,byTool,toolInputs,inventory,hash,read,save,identity};
}

const recordFaults=new Map([
 // [coverage including the handle check, required failure, allowed consequences]
 ['consume/exact-origin-revision',[8,'stale revision rejected','stale leaves original obligations']],
 ['decode/duplicate-nested-origin',[3,'bad raw record rejected','decode failure never turns into empty consumable record']],
 ['IO/failure-flush',[7,'failed write not published','old disk responsibility retained','failed write/flush never reaches publication']],
]);
// A successful native run may still fail coverage accounting. No reader has
// started at this point. Only use the current run's pre-pinned retirement
// callback; the checkpoint checks child termination and storage ownership.
class RecordAssertionCountDrift extends Error {}
export function verifyRecordBeforeReader(verify,result,requiredCase,ran,retireFiles){
 try{verify(result,requiredCase);}
 catch(failure){
  if(failure instanceof RecordAssertionCountDrift&&typeof retireFiles==='function'&&
     requiredCase===undefined&&ran.status===0&&
     !ran.signal&&!ran.error&&!ran.outputLimitExceeded&&result?.pass===true&&
     Array.isArray(result.failures)&&result.failures.length===0&&
     result.realPrivateFileIo===true&&result.productMainRun===false&&result.deviceApiCalls===0){
   try{retireFiles();}
   catch(refusal){throw new AggregateError([failure,refusal],'Record receipt and pinned retirement failed');}
  }
  throw failure;
 }
}
export function recordReceiptVerifier(storm){
 let positive;
 return (result,requiredCase)=>{
  assert.equal(result.realPrivateFileIo,true);
  assert.equal(result.deviceApiCalls,0);
  assert.equal(result.productMainRun,false);
  assert(Array.isArray(result.cases)&&Array.isArray(result.failures));
  assert(Number.isSafeInteger(result.assertions)&&result.assertions>0);
  assert.equal(result.caseCount,result.cases.length);
  const totals=new Map();
  for(const row of result.cases){
   assert(typeof row.name==='string'&&row.name&&!totals.has(row.name),'Duplicate or missing record case: '+row.name);
   assert(Number.isSafeInteger(row.assertions)&&row.assertions>0);
   assert.equal(row.failures,result.failures.filter(f=>f.case===row.name).length);
   totals.set(row.name,row.assertions);
  }
  assert.equal([...totals.values()].reduce((a,b)=>a+b,0),result.assertions,'Unaccounted record assertions');
  assert(result.failures.every(f=>totals.has(f.case)&&typeof f.assertion==='string'&&
    !f.assertion.startsWith('unexpected exception:')&&!f.assertion.startsWith('all store handles released')),
    'Unexpected record failure');
  if(requiredCase){
   assert.equal(result.pass,false);
   assert.deepEqual([...totals.keys()],[requiredCase]);
   const [coverage,required,...consequences]=recordFaults.get(requiredCase)??[];
   const observed=result.failures.map(f=>f.assertion);
   assert(required&&observed.includes(required),'Record fault missed intended assertion');
   assert.equal(totals.get(requiredCase),coverage,'Record control coverage drift');
   assert(new Set(observed).size===observed.length&&
    observed.every(label=>label===required||consequences.includes(label)),
    'Duplicate or unrelated record failure');
   if(positive)assert.equal(totals.get(requiredCase),positive.get(requiredCase),'Record fault changed coverage');
  }else{
   assert.equal(result.pass,true);
   assert.equal(result.failures.length,0);
   assert.equal(result.caseCount,storm?26:176);
   if(!storm)assert.equal(totals.get('carry/sd-two-path-owner-change'),7);
   for(const [name,[coverage]] of recordFaults)
    assert.equal(totals.get(name),coverage,'Missing or changed record control: '+name);
   if(positive)assert.deepEqual(totals,positive,'Record configuration coverage drift');
   const expected=storm?142:899;
   if(result.assertions!==expected)
    throw new RecordAssertionCountDrift('Record assertion total: '+result.assertions+' !== '+expected);
   if(!positive)positive=totals;
  }
 };
}
export function verifyRecordChild(row,pid){
 assert(Number.isInteger(pid)&&pid>0&&pid<=0xffffffff,'Invalid process launch identity');
 assert.equal(row.readerPid,pid,'Reader PID differs from launched process');
 assert.deepEqual(row.loads,Array.from({length:3},()=>({state:'valid',error:0,matched:true})),
                  'Independent reads: ledger, target witness, native owned set');
 assert.equal(row.mode,'independent-process-read');
 for(const key of ['pass','targetWitnessRoundtrip','nativeOwnedSetRoundtrip','historicalOnly'])
  assert.equal(row[key],true,'Missing independent record evidence: '+key);
 assert.equal(row.obligationCount,2,'Independent record obligation count');
}
