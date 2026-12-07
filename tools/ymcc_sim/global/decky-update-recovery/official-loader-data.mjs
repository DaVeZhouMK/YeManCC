import fs from 'node:fs';
import path from 'node:path';
import {loadLock,verifyExecutable} from '../../../decky-loader-contract.mjs';

export const officialLoaderRelativePath='PowerControl/decky/PluginLoader_noconsole.exe';
export function explicitOfficialLoaderData(repoRoot){
 const file=process.env.YMCC_DECKY_OFFICIAL_LOADER_DATA;
 if(file===undefined)return null;
 if(!fs.existsSync(path.join(repoRoot,'.ymcc-source-snapshot','manifest.json')))throw Error('DECKY_LOADER_DATA_REQUIRES_SNAPSHOT');
 return pinOfficialLoaderData(repoRoot,file);
}

// The executable is fixture input data, not a program to launch.
export function pinOfficialLoaderData(repoRoot, file=path.join(repoRoot,officialLoaderRelativePath)){
 if(!path.isAbsolute(file))throw Error('DECKY_LOADER_DATA_ABSOLUTE_PATH_REQUIRED');
 const resolved=path.resolve(file),lock=loadLock(repoRoot);
 if(fs.realpathSync.native(resolved).toLowerCase()!==resolved.toLowerCase())throw Error('DECKY_LOADER_DATA_REPARSE_PATH');
 const before=fs.lstatSync(resolved,{bigint:true});
 if(!before.isFile()||before.size!==BigInt(lock.asset.size))throw Error('DECKY_LOADER_DATA_SIZE_OR_TYPE');
 const fd=fs.openSync(resolved,'r');
 try{
  const bytes=Buffer.alloc(lock.asset.size),opened=fs.fstatSync(fd,{bigint:true});
  const same=(a,b)=>['dev','ino','size','mtimeNs','ctimeNs'].every(key=>a[key]===b[key]);
  // On Windows Node may omit the volume ID in path stats but report it for a handle.
  const matchesPath=(entry)=>same(process.platform==='win32'&&entry.dev===0n?{...entry,dev:opened.dev}:entry,opened);
  if(!matchesPath(before))throw Error('DECKY_LOADER_DATA_CHANGED');
  let offset=0;while(offset<bytes.length){const count=fs.readSync(fd,bytes,offset,bytes.length-offset,null);if(!count)break;offset+=count;}
  const after=fs.lstatSync(resolved,{bigint:true});
  if(offset!==bytes.length||!same(opened,fs.fstatSync(fd,{bigint:true}))||!same(before,after)||!matchesPath(after))throw Error('DECKY_LOADER_DATA_CHANGED');
  const proof=verifyExecutable(bytes,lock);
  return {path:resolved,sha256:proof.sha256,size:proof.bytes,version:lock.version};
 }finally{fs.closeSync(fd);}
}
