// Source stays in the mainline; only test/build artifacts get a separate output directory.
import fs from 'node:fs';import path from 'node:path';
export const root=path.resolve(import.meta.dirname,'../..');

// Standalone runs share one slot. Never use a checkout or cwd as the default.
const workspace=path.resolve('G:/YeManCC-Work');
const requested=process.env.YMCC_DECKY_ARTIFACT_ROOT;
const legacy=process.env.YEMAN_WORKSPACE_ROOT;
function directory(value){
 if(process.platform!=='win32'||!/^G:[\\/]/i.test(value)||
    value.slice(3).split(/[\\/]/).some(part=>/[. ]$|[<>:"|?*\x00-\x1f]/.test(part)||
      /^(?:CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³]|CONIN\$|CONOUT\$) *(?:\.|$)/i.test(part)))
  throw Error('Invalid Decky output path');
 const out=path.resolve(value),rel=path.relative(workspace,out);
 if(!rel||path.isAbsolute(rel)||rel==='..'||rel.startsWith('..'+path.sep))
  throw Error('Decky output outside workspace');
 let current=workspace;
 for(const component of ['',...rel.split(path.sep)]){
  if(component)current=path.join(current,component);
  const entry=fs.lstatSync(current,{throwIfNoEntry:false});
  if(!entry&&component)break;
  if(!entry?.isDirectory()||entry.isSymbolicLink()||path.relative(current,fs.realpathSync.native(current)))
   throw Error('Decky output requires ordinary directories');
 }
 return out;
}
const standalone=path.join(workspace,'Testing/YMCC/Evidence/DeckyRecovery/standalone/sidebar');
export const task=directory(requested??(legacy===undefined?standalone:legacy+'/Build/Tasks/YMCC-Decky-Sidebar'));

// Admission only: never delete a prior receipt or follow links to count it.
// Stream directory entries so a crowded folder cannot force an unbounded listing.
function checkStandalone(reserve=0,slots=0){
 if(!fs.lstatSync(standalone,{throwIfNoEntry:false}))return;
 const pending=[standalone];
 let entries=slots,bytes=reserve;
 while(pending.length){
  const folder=directory(pending.pop());
  const handle=fs.opendirSync(folder);
  try{
   for(let item;(item=handle.readSync())!==null;){
    const file=path.join(folder,item.name);
    if(++entries>=2048)throw Error('Decky standalone entry limit reached');
    const stat=fs.lstatSync(file);
    if(stat.isSymbolicLink())throw Error('Linked Decky standalone entry');
    if(stat.isDirectory())pending.push(file);
    else{
     if(!stat.isFile()||stat.nlink!==1)throw Error('Invalid Decky standalone file');
     bytes+=stat.size;
     if(bytes>=64*1024**2)throw Error('Decky standalone size limit reached');
    }
   }
  }finally{handle.closeSync();}
 }
}
export const validation=directory(path.join(task,'validation'));
const build=directory(path.join(task,'Build'));
const disk=fs.statfsSync(workspace,{bigint:true});
if(disk.bavail*disk.bsize<=20n*1024n**3n)throw Error('Insufficient Decky fixture space');
const relativeSlot=path.relative(standalone,task);
const inSlot=!path.isAbsolute(relativeSlot)&&relativeSlot!=='..'&&!relativeSlot.startsWith('..'+path.sep);
if(inSlot)checkStandalone();
for(const dir of [validation,build]){
 fs.mkdirSync(dir,{recursive:true});
 directory(dir);
}

// Validation consumers accept at most 64 KiB. Check UTF-8 bytes before opening
// a file, and reserve the temporary copy as well as the existing receipt.
export function writeValidation(file,text,{flag='w'}={}){
 if(path.dirname(file)!==validation||!/^[-a-z0-9_]+\.jsonl?$/i.test(path.basename(file))||
    !['w','wx'].includes(flag)||typeof text!=='string')throw Error('Invalid Decky validation receipt');
 const size=Buffer.byteLength(text);
 if(size>65536)throw Error('Decky validation exceeds 64 KiB');
 directory(validation);
 const disk=fs.statfsSync(workspace,{bigint:true});
 if(disk.bavail*disk.bsize<=20n*1024n**3n+BigInt(size))throw Error('Insufficient Decky fixture space');
 if(inSlot)checkStandalone(size,1);
 const existing=fs.lstatSync(file,{throwIfNoEntry:false});
 if(existing&&(!existing.isFile()||existing.isSymbolicLink()||existing.nlink!==1))
  throw Error('Invalid Decky validation target');
 // An exclusive receipt must never replace an existing file. Keep its handle
 // identity too, so a partial write does not permanently occupy its slot.
 const temp=flag==='wx'?file:file+'.partial';
 const fd=fs.openSync(temp,'wx');
 let identity;
 const owned=()=>{
  directory(validation);
  // Windows lstat may report dev=0. Compare two open handles instead.
  const entry=fs.lstatSync(temp,{bigint:true,throwIfNoEntry:false});
  if(!entry?.isFile()||entry.isSymbolicLink()||entry.nlink!==1n)return false;
  const probe=fs.openSync(temp,'r');
  let now;
  try{now=fs.fstatSync(probe,{bigint:true});}finally{fs.closeSync(probe);}
  return identity&&now?.isFile()&&now.nlink===1n&&now.dev===identity.dev&&
   now.ino===identity.ino&&now.birthtimeNs===identity.birthtimeNs;
 };
 try{
  try{
   identity=fs.fstatSync(fd,{bigint:true});
   fs.writeFileSync(fd,text);
   if(fs.fstatSync(fd).size!==size)throw Error('Short Decky validation write');
  }finally{fs.closeSync(fd);}
  if(!owned())throw Error('Decky validation temporary changed');
  if(flag==='w')fs.renameSync(temp,file);
 }catch(error){
  if(owned())fs.unlinkSync(temp);
  throw error;
 }
}

// Never read a growing external fixture with an unbounded readFileSync.
export function readDeckyInput(file,limit){
 if(!Number.isSafeInteger(limit)||limit<1||limit>32*1024**2)throw Error('Invalid Decky input limit');
 if(typeof file!=='string'||!/^G:[\\/]/i.test(file)||/[<>:"|?*\x00-\x1f]|[. ]$/.test(file.slice(3))||
    file.slice(3).split(/[\\/]/).some(part=>part==='..'||/[. ]$/.test(part)))
  throw Error('Invalid Decky input path');
 directory(path.dirname(file));
 const entry=fs.lstatSync(file);
 if(!entry.isFile()||entry.isSymbolicLink()||entry.nlink!==1||path.relative(file,fs.realpathSync.native(file)))
  throw Error('Invalid Decky input file');
 const fd=fs.openSync(file,'r');
 try{
  const before=fs.fstatSync(fd,{bigint:true});
  if(!before.isFile()||before.nlink!==1n||before.size<1n||before.size>BigInt(limit))
   throw Error('Invalid Decky input size');
  const data=Buffer.alloc(Number(before.size));
  for(let offset=0;offset<data.length;){
   const n=fs.readSync(fd,data,offset,data.length-offset,null);
   if(!n)throw Error('Short Decky input');
   offset+=n;
  }
  const after=fs.fstatSync(fd,{bigint:true});
  if(before.size!==after.size||before.mtimeNs!==after.mtimeNs||before.ctimeNs!==after.ctimeNs)
   throw Error('Decky input changed while reading');
  return data;
 }finally{fs.closeSync(fd);}
}
