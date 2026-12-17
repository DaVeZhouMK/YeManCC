import fs from 'node:fs';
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
  const owned=stat=>created&&stat.isFile()&&stat.nlink===1n&&stat.ino!==0n&&
   stat.dev===created.dev&&stat.ino===created.ino&&stat.birthtimeNs===created.birthtimeNs;
  try{
   const current=io.lstatSync(dest,{bigint:true});
   if(owned(current)&&current.size<BigInt(data.length)){
    const prefix=io.readFileSync(dest);
    const last=io.lstatSync(dest,{bigint:true});
    if(owned(last)&&last.size===current.size&&last.mtimeNs===current.mtimeNs&&
       prefix.equals(data.subarray(0,Number(current.size))))io.unlinkSync(dest);
   }
  }catch(cleanupError){console.error('FAILURE_ARCHIVE_PARTIAL_RETAINED:',cleanupError.message);}
  throw error;
 }
}

// Count only sibling scratch runs while the caller holds the storage reservation.
export function checkScratchBudget(current,family,io=fs){
 const browser=family==='browser';
 const pattern=browser?/^boot-file-ui-[a-z0-9]{6}$/i:family==='boot'?/^hwinfo-boot-[a-z0-9]{6}$/i:/^hwinfo-committed-delivery-[a-z0-9]{6}$/i;
 const label=browser?'BROWSER':family==='boot'?'BOOT':'COMMITTED';
 assert(['boot','committed-delivery','browser'].includes(family)&&pattern.test(path.basename(current)),'INVALID_SCRATCH_FAMILY');
 const parent=path.dirname(current);
 let runs=0,entries=0,bytes=0;
 const pending=[];
 for(const name of io.readdirSync(parent)){
  if(browser&&name.toLowerCase()==='browser-failures'){
   const store=path.join(parent,name);
   const stat=io.lstatSync(store);
   if(stat.isSymbolicLink()||!stat.isDirectory())throw Error('BROWSER_FAILURE_LINK: '+store);
   const children=io.readdirSync(store);
   if((runs+=children.length)>=64)throw Error('BROWSER_FAILURE_RUN_LIMIT: '+parent);
   entries+=children.length;
   for(const child of children){
    if(!/^[A-F0-9]{64}\.zip$/.test(child))throw Error('BROWSER_FAILURE_INVALID_FILE');
    const item=path.join(store,child),file=io.lstatSync(item);
    if(file.isSymbolicLink()||!file.isFile()||file.nlink!==1)throw Error('BROWSER_FAILURE_LINK: '+item);
    bytes+=file.size;
    if(bytes>112*1024*1024)throw Error('BROWSER_FAILURE_BYTE_LIMIT: '+parent);
   }
   continue;
  }
  if(!pattern.test(name)||name===path.basename(current))continue;
  if(++runs>=(browser?64:16))throw Error(label+'_FAILURE_RUN_LIMIT: '+parent);
  pending.push(path.join(parent,name));
 }
 while(pending.length){
  const file=pending.pop(),stat=io.lstatSync(file);
  if(stat.isSymbolicLink())throw Error(label+'_FAILURE_LINK: '+file);
  if(stat.isDirectory()){
   const children=io.readdirSync(file);
   entries+=children.length;
   if(entries>2048)throw Error(label+'_FAILURE_ENTRY_LIMIT: '+parent);
   for(const child of children)pending.push(path.join(file,child));
  }else{
   assert(stat.isFile(),label+'_FAILURE_INVALID_FILE');
   bytes+=stat.size;
   if(bytes+16*1024*1024>128*1024*1024)throw Error(label+'_FAILURE_BYTE_LIMIT: '+parent);
  }
 }
 return {runs,entries,bytes};
}
