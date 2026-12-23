import fs from 'node:fs';
import {deflateRawSync,inflateRawSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';

export const archivePowerShell='G:/YeManCC-Work/Environment/Toolchains/PowerShell/7.4.6/pwsh.exe';
export function archiveEnvironment(owner,env=process.env){
 const inherited=Object.fromEntries(Object.entries(env).filter(([key])=>
  !['TEMP','TMP','TMPDIR','PSMODULEANALYSISCACHEPATH','POWERSHELL_TELEMETRY_OPTOUT'].includes(key.toUpperCase())));
 return {...inherited,TEMP:owner,TMP:owner,TMPDIR:owner,PSModuleAnalysisCachePath:'NUL',POWERSHELL_TELEMETRY_OPTOUT:'1'};
}

export function writeFailureArchive(dest,data,io=fs){
 assert((path.basename(dest)==='failure.zip'||(path.basename(path.dirname(dest))==='browser-failures'&&/^[A-F0-9]{64}\.zip$/.test(path.basename(dest))))&&Buffer.isBuffer(data)&&data.length>0&&data.length<=16*1024*1024);
 const fd=io.openSync(dest,'wx');
 let created;
 try{
  try{
   created=io.fstatSync(fd,{bigint:true});
   io.writeFileSync(fd,data);
   io.fsyncSync(fd);
  }finally{io.closeSync(fd);}
 }catch(error){
  const identity=stat=>created&&stat.isFile()&&stat.nlink===1n&&stat.ino!==0n&&
   stat.ino===created.ino&&stat.birthtimeNs===created.birthtimeNs;
  try{
   const current=io.lstatSync(dest,{bigint:true});
   if(identity(current)&&current.size<BigInt(data.length)){
    // Windows lstat may lack the descriptor volume ID. Never treat zero
    // as a wildcard: re-open and compare both descriptors before retirement.
    const missingVolume=process.platform==='win32'&&current.dev===0n&&created.dev!==0n;
    const stable=s=>identity(s)&&s.size===current.size&&s.mtimeNs===current.mtimeNs;
    let prefix;
    if(missingVolume){
     const reader=io.openSync(dest,'r');
     try{
      const matches=()=>{const s=io.fstatSync(reader,{bigint:true});return stable(s)&&s.dev===created.dev;};
      if(matches()){
       const buf=Buffer.alloc(Number(current.size));
       if(io.readSync(reader,buf,0,buf.length,0)===buf.length&&matches())prefix=buf;
      }
     }finally{io.closeSync(reader);}
    }else if(current.dev===created.dev)prefix=io.readFileSync(dest);
    const last=io.lstatSync(dest,{bigint:true});
    if(stable(last)&&last.dev===current.dev&&prefix?.equals(data.subarray(0,Number(current.size))))io.unlinkSync(dest);
   }
  }catch(cleanupError){console.error('FAILURE_ARCHIVE_PARTIAL_RETAINED:',cleanupError.message);}
  throw error;
 }
}

// Stop at the first budget violation, even on a large pre-policy directory.
// Injected filesystem models may implement only the original readdirSync API.
function* scratchNames(io,dir){
 if(!io.opendirSync){
  yield* io.readdirSync(dir);
  return;
 }
 const cursor=io.opendirSync(dir,{bufferSize:16});
 try{
  let entry;
  while((entry=cursor.readSync())!==null)yield entry.name;
 }finally{cursor.closeSync();}
}

// Count only sibling scratch runs while the caller holds the storage reservation.
export function checkScratchBudget(current,family,io=fs){
 return scanScratch(path.dirname(current),family,io,path.basename(current));
}

// The read-only inventory has no pending run. It can report a full family
// but must never authorize a launch or change the writer's reservation.
// Independent decoder. It never creates paths or trusts an archive to authorize deletion.
const packMagic=Buffer.from('YMCCBR01');
const packHash=data=>createHash('sha256').update(data).digest('hex');
export function verifyBrowserPack(data,expectedHash){
 assert(Buffer.isBuffer(data)&&data.length>=13&&data.length<=16*1024*1024);
 assert(data.subarray(0,8).equals(packMagic)&&packHash(data)===expectedHash,'PACK_IDENTITY');
 const expand=(buf,limit)=>{
  const result=inflateRawSync(buf,{maxOutputLength:limit,info:true});
  assert.equal(result.engine.bytesWritten,buf.length,'PACK_TRAILING_DATA');
  return result.buffer;
 };
 let offset=12+data.readUInt32LE(8);
 assert(offset>12&&offset<=data.length);
 const header=expand(data.subarray(12,offset),4*1024*1024);
 const parsed=JSON.parse(header);
 assert(Array.isArray(parsed)&&parsed.length===2);
 const [table,tree]=parsed;
 assert(Array.isArray(table)&&table.length<=8192&&Array.isArray(tree)&&tree.length<=64);
 const blocks=new Map(),used=new Set(),paths=new Map();
 for(const row of table){
  assert(Array.isArray(row)&&row.length===2);
  const [key,n]=row;
  assert(typeof key==='string'&&/^[0-9a-f]{64}$/.test(key)&&!blocks.has(key));
  assert(Number.isSafeInteger(n)&&n>0&&offset+n<=data.length);
  blocks.set(key,data.subarray(offset,offset+n));offset+=n;
 }
 assert.equal(offset,data.length);
 let checked=0,entries=0,references=0;
 const roots=new Set();
 for(const record of tree){
  assert(Array.isArray(record)&&record.length===2);
  const [root,rows]=record;
  assert(typeof root==='string'&&Array.isArray(rows)&&rows.length>0);
  const shared=/^browser-failures\/[A-F0-9]{64}\.zip$/.test(root);
  assert(shared||/^boot-file-ui-[a-z0-9]{6}$/i.test(root));
  assert(!roots.has(root.toLowerCase()));roots.add(root.toLowerCase());
  for(const row of rows){
   assert(++entries<=2112&&Array.isArray(row));
   const [leaf,size,sha,keys]=row;
   assert(typeof leaf==='string'&&leaf.length<=1024);
   if(leaf)for(const part of leaf.split('/')){
    assert(part.length<=255&&!/[\x00-\x1f<>:"\\|?*]|[. ]$/.test(part)&&part.length>0);
    assert(!/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
   }
   const name=(leaf?root+'/'+leaf:root).toLowerCase();
   assert(!paths.has(name),'PACK_DUPLICATE_PATH');paths.set(name,size);
   if(!leaf)assert(shared?size!=='dir':size==='dir');
   if(size==='dir'){assert.equal(row.length,2);continue;}
   assert(row.length===4&&Number.isSafeInteger(size)&&size>=0&&checked+size<=128*1024*1024);
   assert(Array.isArray(keys)&&(references+=keys.length)<=8192);
   const hash=createHash('sha256');let bytes=0;
   for(const key of keys){
    assert(blocks.has(key));used.add(key);
    const chunk=expand(blocks.get(key),65536);
    assert(chunk.length&&packHash(chunk)===key);
    bytes+=chunk.length;assert(bytes<=size);hash.update(chunk);
   }
   assert.equal(bytes,size);assert.equal(hash.digest('hex'),sha);checked+=size;
   if(shared)assert(!leaf&&size>0&&size<=16*1024*1024&&root.endsWith(sha.toUpperCase()+'.zip'));
  }
 }
 for(const name of paths.keys())if(!name.startsWith('browser-failures/')){
  assert.equal(paths.get(path.posix.dirname(name)==='.'?name:path.posix.dirname(name)),'dir');
 }
 assert.equal(used.size,blocks.size);
 return {tree,checked,entries};
}

// Keep a private, verified copy. Never resolve a caller's key as a disk path.
// Exact member lookup also keeps two same-named failures in separate runs.
export function openBrowserPack(data,expectedHash){
 assert(Buffer.isBuffer(data)&&data.length<=16*1024*1024);
 const copy=Buffer.from(data);
 const {tree,checked,entries}=verifyBrowserPack(copy,expectedHash);
 const index=new Map(),members=new Map();
 let at=12+copy.readUInt32LE(8);
 const [table]=JSON.parse(inflateRawSync(copy.subarray(12,at),{maxOutputLength:4*1024*1024}));
 for(const [key,size] of table){
  index.set(key,copy.subarray(at,at+size));at+=size;
 }
 for(const [root,rows] of tree)for(const [leaf,size,sha,keys] of rows){
  if(size==='dir')continue;
  const name=leaf?root+'/'+leaf:root;
  members.set(name,{size,sha,keys});
 }
 function* read(name){
  const member=members.get(name);
  assert(member,'PACK_UNKNOWN_MEMBER');
  for(const key of member.keys)yield inflateRawSync(index.get(key),{maxOutputLength:65536});
 }
 return {checked,entries,read,files:[...members].map(([name,{size,sha}])=>({name,size,sha}))};
}

function checkRestoration(pack,parent){
 let restored=0;
 for(const {name,size,sha} of pack.files){
  let file=parent;
  for(const part of name.split('/')){
   file=path.join(file,part);
   const item=fs.lstatSync(file);
   assert(!item.isSymbolicLink()&&!path.relative(file,fs.realpathSync.native(file)),'PACK_REDIRECT');
  }
  const stat=fs.lstatSync(file,{bigint:true});
  assert(stat.isFile()&&stat.nlink===1n&&stat.size===BigInt(size));
  const fd=fs.openSync(file,'r');
  try{
   const same=()=>{const current=fs.fstatSync(fd,{bigint:true});
    return current.ino===stat.ino&&current.birthtimeNs===stat.birthtimeNs&&current.size===stat.size&&
      current.mtimeNs===stat.mtimeNs&&current.nlink===1n;};
   assert(same(),'PACK_SOURCE_CHANGED');
   const hash=createHash('sha256'),buf=Buffer.allocUnsafe(65536);
   let count=0;
   for(const part of pack.read(name)){
    const n=fs.readSync(fd,buf,0,part.length,null);
    assert(n===part.length&&buf.subarray(0,n).equals(part),'PACK_RESTORE_MISMATCH');
    count+=n;hash.update(part);
   }
   assert(count===size&&hash.digest('hex')===sha&&same(),'PACK_RESTORE_CHANGED');
   restored+=count;
  }finally{fs.closeSync(fd);}
 }
 assert.equal(restored,pack.checked);
 return pack.files.length;
}
// Trial remains memory-only. No publication or change to run accounting.
function consolidationTrial(onVerified){
 const blocks=new Map(),files=new Map(),limit=16*1024*1024;
 let stored=0,duplicateBytes=0,references=0,overflow=false;
 const digest=b=>createHash('sha256').update(b).digest('hex');
 function add(file,bytes){
  if(overflow)return;
  if(++references>8192){overflow=true;blocks.clear();files.clear();return;}
  const key=digest(bytes);
  if(!files.has(file))files.set(file,[]);
  files.get(file).push(key);
  if(blocks.has(key)){duplicateBytes+=bytes.length;return;}
  const compressed=deflateRawSync(bytes);
  stored+=compressed.length;
  if(stored>limit){overflow=true;blocks.clear();files.clear();return;}
  blocks.set(key,compressed);
 }
 function finish(groups,originalBytes,parent){
  const rejected={fits:false,limit,verified:false};
  if(overflow)return rejected;
  const index=[...blocks.keys()];
  const manifest=[...groups].map(([root,rows])=>[root,rows.map(([leaf,size,sha])=>{
   if(size==='dir')return [leaf,size];
   const keys=files.get(path.join(parent,root,leaf))??[];
   return [leaf,size,sha,keys];
  })]);
  const raw=Buffer.from(JSON.stringify([index.map(k=>[k,blocks.get(k).length]),manifest]));
  if(raw.length>4*1024*1024)return rejected;
  const header=deflateRawSync(raw);
  const packedBytes=12+header.length+stored;
  if(packedBytes>limit)return rejected;
  const length=Buffer.alloc(4);length.writeUInt32LE(header.length);
  const packed=Buffer.concat([packMagic,length,header,...blocks.values()]);
  blocks.clear();
  const sha256=packHash(packed);
  const {tree,checked,entries}=verifyBrowserPack(packed,sha256);
  assert.deepEqual(tree,manifest);
  assert.equal(checked,originalBytes);
  onVerified?.(packed,sha256,tree);
  return {fits:true,verified:true,sha256,entries,originalBytes,packedBytes,duplicateBytes,limit,records:tree.length};
 }
 return {add,finish};
}
// Positive references only: absence from these indexes is NOT permission
// to remove a file. No recursive walk through historical evidence or archives.
function reviewReferences(parent,groups){
 const root=path.resolve(parent,'../../../../../..');
 assert(!path.relative(root,'G:/YeManCC-Work'));
 const matches=new Map(),tokens=new Map();
 for(const [name,rows] of groups){
  const marker=path.basename(name,'.zip').toLowerCase();
  for(const token of [marker,...rows.filter(r=>r[2]).map(r=>r[2])]){
   if(!tokens.has(token))tokens.set(token,new Set());
   tokens.get(token).add(name);
  }
 }
 const inputs=[];
 let bytes=0;
 for(const relative of ['\u6a21\u62df\u5939\u5177-\u552f\u4e00\u4fdd\u7559','Testing/YMCC/State','Testing/YMCC/Reports']){
  const dir=path.join(root,relative);
  assert(!path.relative(dir,fs.realpathSync.native(dir))&&!fs.lstatSync(dir).isSymbolicLink());
  for(const leaf of scratchNames(fs,dir)){
   if(!/\.(?:json|md|ps1)$/i.test(leaf))continue;
   const file=path.join(dir,leaf),stat=fs.lstatSync(file);
   assert(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1);
   assert(inputs.length<256&&stat.size<=8*1024*1024&&(bytes+=stat.size)<=32*1024*1024);
   const fd=fs.openSync(file,'r'),buf=Buffer.alloc(stat.size);
   try{
    const same=()=>{const s=fs.fstatSync(fd);return s.ino===stat.ino&&s.size===stat.size&&s.mtimeMs===stat.mtimeMs;};
    assert(same()&&fs.readSync(fd,buf,0,buf.length,0)===buf.length&&same(),'REFERENCE_CHANGED');
   }finally{fs.closeSync(fd);}
   const source=relative+'/'+leaf;
   inputs.push([source,packHash(buf)]);
   const text=buf.toString(buf[0]===255&&buf[1]===254?'utf16le':'utf8');
   for(const [token] of text.matchAll(/boot-file-ui-[a-z0-9]{6}|[0-9a-f]{64}/gi)){
    for(const name of tokens.get(token.toLowerCase())??[]){
     if(!matches.has(name))matches.set(name,new Set());
     matches.get(name).add(source);
    }
   }
  }
 }
 return {scope:'top-level recovery, State and Reports text only',files:inputs.length,bytes,
  digest:packHash(JSON.stringify(inputs.sort())),deletionAuthorized:false,
  referenced:[...matches].map(([name,set])=>({name,sources:[...set].sort()}))};
}
// Historical native receipts describe only the child. Never infer parent
// acceptance, job retirement or permission to reclaim from a PASS line.
function reviewBaseline(parent,groups,refs,receipts){
 const pinned=new Set(refs.referenced.map(x=>x.name.toLowerCase()));
 const result={parentAcceptance:'unknown',deletionAuthorized:false,observed:[],held:[],bytes:0};
 const required=['compile-process.json','compile.log','native-execution-identity.json','native-process.json',
  'native-source-inputs.json','result.log','settings-baseline-native.cpp','settings-baseline-native.exe',
  'settings-baseline-native.obj','source-dependencies.json','source-segments.json'];
 for(const [name,rows] of groups){
  const files=new Map(rows.map(r=>[r[0],r]));
  if(!files.has('rt/settings-baseline-native.obj'))continue;
  try{
   assert(!pinned.has(name.toLowerCase()),'INDEX_REFERENCE');
   assert(rows.length===required.length+2&&files.get('')?.[1]==='dir'&&files.get('rt')?.[1]==='dir'&&
    required.every(f=>Number.isSafeInteger(files.get('rt/'+f)?.[1])),'LAYOUT');
   const dir=path.join(parent,name,'rt');
   const read=f=>receipts.get(path.join(dir,f)).toString('utf8');
   const build=JSON.parse(read('compile-process.json')),run=JSON.parse(read('native-process.json'));
   const identity=JSON.parse(read('native-execution-identity.json'));
   const report=JSON.parse(read('result.log').trimEnd().split('\n').at(-1));
   for(const r of [build,run])assert(r.exitCode===0&&r.signal===null&&r.error===null&&Number.isSafeInteger(r.pid)&&r.pid>0&&
    r.cwd===dir&&Date.parse(r.startedAtUtc)<=Date.parse(r.endedAtUtc),'PROCESS');
   assert(Date.parse(build.endedAtUtc)<=Date.parse(run.startedAtUtc)&&run.program===path.join(dir,'settings-baseline-native.exe'),'ORDER');
   assert.equal(identity.scope,'original-default');
   assert.equal(identity.generatedConsumerSha256,files.get('rt/settings-baseline-native.cpp')[2]);
   assert.equal(identity.executableSha256,files.get('rt/settings-baseline-native.exe')[2]);
   assert.deepEqual(run.args,identity.args);
   assert(report.status==='PASS'&&report.installedSettingsWritten===false&&report.hardwareValidated===false&&
    report.cases===41&&report.ioChecks===1410&&report.negativeWrites===33,'RESULT');
   const bytes=rows.reduce((n,[,size])=>n+(size==='dir'?0:size),0);
   result.observed.push({name,bytes,objectBytes:files.get('rt/settings-baseline-native.obj')[1],cases:report.cases});
   result.bytes+=bytes;
  }catch(error){result.held.push({name,reason:error.code||'RECEIPT_INCOMPLETE'});}
 }
 return result;
}
function scanScratch(parent,family,io,skip,review=false,trial=false){
 const receipts=new Map();
 const plan=trial&&family==='browser'?consolidationTrial(typeof trial==='function'?trial:undefined):null;
 const inventory=skip===null;
 const largest=[],groups=new Map();
 // Optional read-only comparison: preserve relative names, empty directories
 // and every file byte. This is not evidence of ownership or retirement.
 function note(file,stat){
  if(!review)return;
  const parts=path.relative(parent,file).split(path.sep);
  const name=parts.splice(0,parts[0].toLowerCase()==='browser-failures'?2:1).join('/');
  if(!groups.has(name))groups.set(name,[]);
  const rows=groups.get(name),leaf=parts.join('/');
  if(stat.isDirectory()){rows.push([leaf,'dir']);return;}
  assert(stat.isFile()&&stat.nlink===1,'REVIEW_SHARED_FILE');
  const fd=io.openSync(file,'r'),hash=createHash('sha256');
  try{
   // Windows path stats may expose dev=0 while descriptor stats have a volume ID.
   const volume=io.fstatSync(fd).dev;
   const same=(s,dev=volume)=>s.dev===dev&&s.ino===stat.ino&&s.size===stat.size&&s.mtimeMs===stat.mtimeMs&&s.nlink===1;
   assert(same(io.fstatSync(fd)),'REVIEW_CHANGED');
   const capture=review==='refs'&&family==='browser'&&stat.size<=65536&&receipts.size<256&&
    /^rt\/(?:compile-process\.json|native-process\.json|native-execution-identity\.json|result\.log)$/.test(leaf);
   const buf=Buffer.allocUnsafe(65536);
   if(capture)receipts.set(file,Buffer.alloc(stat.size));
   for(let left=stat.size;left;){
    const n=io.readSync(fd,buf,0,Math.min(left,buf.length),null);
    assert(n>0,'REVIEW_SHORT_READ');
    if(capture)buf.copy(receipts.get(file),stat.size-left,0,n);
    plan?.add(file,buf.subarray(0,n));hash.update(buf.subarray(0,n));left-=n;
   }
   assert(same(io.fstatSync(fd))&&same(io.lstatSync(file),stat.dev),'REVIEW_CHANGED');
  }finally{io.closeSync(fd);}
  rows.push([leaf,stat.size,hash.digest('hex')]);
 }
 function summary(){
  assert(groups.size===runs,'REVIEW_COUNT');
  const matches=new Map();
  let archived=0;
  for(const [name,rows] of groups){
   if(name.includes('/')||rows.some(([p])=>p==='failure.zip'))archived++;
   const key=JSON.stringify(rows.map(row=>JSON.stringify(row)).sort());
   if(!matches.has(key))matches.set(key,[]);
   matches.get(key).push(name);
  }
  const references=review==='refs'&&browser?reviewReferences(parent,groups):null;
  return {...(references?{references,nativeReview:reviewBaseline(parent,groups,references,receipts)}:{}),...(plan?{trial:plan.finish(groups,bytes,parent)}:{}),archived,loose:runs-archived,identicalTrees:[...matches.values()].filter(names=>names.length>1)};
 }
 function account(file,size){
  bytes+=size;
  if(inventory){
   largest.push({path:path.relative(parent,file),bytes:size});
   largest.sort((a,b)=>b.bytes-a.bytes||a.path.localeCompare(b.path));
   if(largest.length>5)largest.pop();
  }
 }
 const browser=family==='browser';
 const pattern=browser?/^boot-file-ui-[a-z0-9]{6}$/i:family==='boot'?/^hwinfo-boot-[a-z0-9]{6}$/i:/^hwinfo-committed-delivery-[a-z0-9]{6}$/i;
 const label=browser?'BROWSER':family==='boot'?'BOOT':'COMMITTED';
 assert(['boot','committed-delivery','browser'].includes(family)&&(inventory||pattern.test(skip)),'INVALID_SCRATCH_FAMILY');
 const maxRuns=browser?64:16;
 const maxPrior=maxRuns-(inventory?0:1);
 let runs=0,entries=0,bytes=0;
 function checkArchive(item,file){
  if(!file.isFile()||file.size===0)throw Error(label+'_FAILURE_INVALID_FILE: '+item);
  if(file.size>16*1024*1024)throw Error(label+'_FAILURE_BYTE_LIMIT: '+item);
 }
 const pending=[];
 for(const name of scratchNames(io,parent)){
  if(browser&&name.toLowerCase()==='browser-failures'){
   const store=path.join(parent,name);
   const stat=io.lstatSync(store);
   if(stat.isSymbolicLink()||!stat.isDirectory())throw Error('BROWSER_FAILURE_LINK: '+store);
   for(const child of scratchNames(io,store)){
    if(++runs>maxPrior)throw Error('BROWSER_FAILURE_RUN_LIMIT: '+parent);
    entries++;
    if(!/^[A-F0-9]{64}\.zip$/.test(child))throw Error('BROWSER_FAILURE_INVALID_FILE');
    const item=path.join(store,child),file=io.lstatSync(item);
    if(file.isSymbolicLink()||!file.isFile()||file.nlink!==1)throw Error('BROWSER_FAILURE_LINK: '+item);
    checkArchive(item,file);
    account(item,file.size);
    if(bytes>(inventory?128:112)*1024*1024)throw Error('BROWSER_FAILURE_BYTE_LIMIT: '+parent);
    note(item,file);
   }
   continue;
  }
  if(!pattern.test(name)||name===skip)continue;
  if(++runs>maxPrior)throw Error(label+'_FAILURE_RUN_LIMIT: '+parent);
  pending.push(path.join(parent,name));
 }
 while(pending.length){
  const file=pending.pop(),stat=io.lstatSync(file);
  if(stat.isSymbolicLink())throw Error(label+'_FAILURE_LINK: '+file);
  if((browser||family==='boot')&&path.basename(file).toLowerCase()==='failure.zip'&&
     path.dirname(path.dirname(file))===parent)checkArchive(file,stat);
  if(stat.isDirectory()){
   for(const child of scratchNames(io,file)){
    if(++entries>2048)throw Error(label+'_FAILURE_ENTRY_LIMIT: '+parent);
    pending.push(path.join(file,child));
   }
  }else{
   assert(stat.isFile(),label+'_FAILURE_INVALID_FILE');
   account(file,stat.size);
   if(bytes>(inventory?128:112)*1024*1024)throw Error(label+'_FAILURE_BYTE_LIMIT: '+parent);
  }
  note(file,stat);
 }
 if(inventory)return {...(review?{review:summary()}:{}),runs,maxRuns,remainingRuns:maxRuns-runs,entries,bytes,
  remainingBytes:128*1024*1024-bytes,belowArchiveReserve:bytes>112*1024*1024,largest};
 return {runs,entries,bytes};
}

// Never overwrite an existing pack. An interrupted publication leaves at most
// the two fixed names and does not authorize retirement of any input.
function publishSnapshot(parent,packed,expected,limits,io=fs){
 assert(limits.runEntries>=2&&packed.length<=limits.runBytes);
 const stage=path.join(parent,'browser-retention.pending');
 const dest=path.join(parent,'browser-retention.ymccbr');
 function read(file,links,owner){
  const stat=io.lstatSync(file,{bigint:true});
  const matches=s=>s.isFile()&&s.nlink===links&&s.size===BigInt(packed.length)&&
   s.ino!==0n&&s.ino===stat.ino&&s.birthtimeNs===stat.birthtimeNs&&
   (!owner||s.ino===owner.ino&&s.birthtimeNs===owner.birthtimeNs);
  assert(matches(stat)&&!path.relative(file,io.realpathSync.native(file)),'PACK_OUTPUT_CHANGED');
  const fd=io.openSync(file,'r');
  try{
   const check=()=>{const s=io.fstatSync(fd,{bigint:true});assert(matches(s)&&(!owner||s.dev===owner.dev));};
   check();
   const bytes=Buffer.alloc(packed.length);
   for(let i=0;i<bytes.length;){
    const n=io.readSync(fd,bytes,i,bytes.length-i,i);
    assert(n>0,'PACK_SHORT_READ');i+=n;
   }
   check();
   assert(bytes.equals(packed),'PACK_OUTPUT_CONFLICT');
   return openBrowserPack(bytes,expected);
  }finally{io.closeSync(fd);}
 }
 assert(!io.lstatSync(stage,{throwIfNoEntry:false}),'PACK_PENDING_REVIEW');
 if(io.lstatSync(dest,{throwIfNoEntry:false}))return {reused:true,pack:read(dest,1n)};
 const fd=io.openSync(stage,'wx');
 let owner;
 try{
  owner=io.fstatSync(fd,{bigint:true});
  io.writeFileSync(fd,packed);io.fsyncSync(fd);
 }finally{io.closeSync(fd);}
 read(stage,1n,owner);
 io.linkSync(stage,dest);
 read(dest,2n,owner);
 read(stage,2n,owner);
 io.unlinkSync(stage);
 return {reused:false,pack:read(dest,1n,owner)};
}

// Maintenance only. One exclusive, delete-on-close staging file; no browser
// launch, retained pack, or release of historical slots, even after success.
async function stagingCheck(parent,publishHash){
 assert(!process.env.YMCC_SIM_MANAGED_RUN&&process.version==='v22.14.0'&&process.versions.uv==='1.49.2');
 const {withRetentionSnapshotWriter}=await import('./hwinfo_fixture_output.mjs');
 return withRetentionSnapshotWriter(limits=>{
  const file=path.join(parent,'browser-retention.stage');
  let checked,restoredFiles,candidate;
  const before=scanScratch(parent,'browser',fs,null,true,(packed,sha,tree)=>{
   if(publishHash){
    assert.equal(sha,publishHash,'PACK_SOURCE_DRIFT');
    candidate=packed;
   }
   assert(limits.runBytes>=packed.length&&limits.runEntries>=1);
   const space=fs.statfsSync(parent,{bigint:true});
   assert(space.bavail*space.bsize>=BigInt(limits.minimumFreeBytes)+BigInt(packed.length));
   const {O_CREAT,O_EXCL,O_RDWR}=fs.constants;
   // Same pinned Windows temporary/exclusive flags as the writer reservation.
   const fd=fs.openSync(file,O_CREAT|O_EXCL|O_RDWR|0x40|0x10000000);
   try{
    fs.writeFileSync(fd,packed);
    fs.fsyncSync(fd);
    assert.equal(fs.fstatSync(fd).size,packed.length);
    const copy=Buffer.alloc(packed.length);
    for(let i=0;i<copy.length;){
     const n=fs.readSync(fd,copy,i,Math.min(65536,copy.length-i),i);
     assert(n>0,'PACK_SHORT_READ');i+=n;
    }
    assert(copy.equals(packed),'PACK_READBACK');
    const result=openBrowserPack(copy,sha);
    restoredFiles=checkRestoration(result,parent);
    checked=result.checked;
   }finally{fs.closeSync(fd);}
   assert(!fs.lstatSync(file,{throwIfNoEntry:false}),'PACK_STAGING_RETAINED');
  });
  assert(before.review.trial.verified&&checked===before.bytes,'PACK_STAGE_NOT_VERIFIED');
  const after=scanScratch(parent,'browser',fs,null,true,true);
  assert.deepEqual(after.review.trial,before.review.trial,'PACK_SOURCE_DRIFT');
  if(publishHash){
   const {pack,reused}=publishSnapshot(parent,candidate,publishHash,limits);
   assert.equal(checkRestoration(pack,parent),restoredFiles);
   return {retained:true,reused,restoredFiles,deletionAuthorized:false,...before.review.trial};
  }
  return {stagingVerified:true,restoredFiles,sourceRechecked:true,retained:false,deletionAuthorized:false,...before.review.trial};
 });
}

if(process.argv[1]&&path.resolve(process.argv[1])===import.meta.filename){
 const publish=process.argv[2]==='--publish-retention';
 const staging=process.argv[2]==='--check-staging';
 const trial=process.argv[2]==='--consolidation-trial';
 const review=process.argv[2]==='--review-references'?'refs':trial||process.argv[2]==='--review-retention';
 assert(publish?process.argv.length===4&&/^[0-9a-f]{64}$/.test(process.argv[3]):process.argv.length===3&&(staging||review||process.argv[2]==='--storage-status'),'Expected --storage-status, --review-retention, --review-references, --consolidation-trial or --check-staging');
 const parent=path.resolve('G:/YeManCC-Work/Testing/YMCC/Evidence/Build/Sim/Temp');
 assert(process.platform==='win32');
 let dir=path.parse(parent).root;
 for(const part of parent.slice(dir.length).split(path.sep)){
  dir=path.join(dir,part);
  const info=fs.lstatSync(dir);
  assert(info.isDirectory()&&!info.isSymbolicLink()&&!path.relative(dir,fs.realpathSync.native(dir)));
 }
 if(staging||publish){
  console.log(JSON.stringify(await stagingCheck(parent,publish?process.argv[3]:undefined)));
 }else{
 const families={};
 for(const family of ['boot','browser','committed-delivery']){
  try{families[family]=scanScratch(parent,family,fs,null,review,trial);}
  catch(error){families[family]={incomplete:true,error:error.message};process.exitCode=1;}
 }
 console.log(JSON.stringify({parent,readOnly:true,atomicSnapshot:false,deletionAuthorized:false,families}));
 }
}
