import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
const markerName='.ymcc-browser-owner.json';
const digest=data=>crypto.createHash('sha256').update(data).digest('hex');
const key=(evidenceRoot,scratchRoot,nonce)=>digest(path.resolve(evidenceRoot)+'\0'+path.resolve(scratchRoot)+'\0'+nonce);
function scratchBase(){
 if(process.platform!=='win32')throw Error('FAN_BROWSER_SCRATCH_WORKSPACE');
 const workspace=path.resolve('G:/YeManCC-Work'),temp=path.join(workspace,'Temp');
 for(const directory of [workspace,temp]){
  const entry=fs.lstatSync(directory);
  if(!entry.isDirectory()||entry.isSymbolicLink()||path.relative(directory,fs.realpathSync.native(directory)))throw Error('FAN_BROWSER_SCRATCH_WORKSPACE');
 }
 return temp;
}
export function verifyScratch(record,evidenceRoot){
 if(!record||record.schemaVersion!==1||record.kind!=='owned-browser-scratch'||!path.isAbsolute(evidenceRoot)||!['root','tempBase','evidenceRoot'].every(name=>typeof record[name]==='string'&&path.isAbsolute(record[name])&&!/[\0\r\n]/.test(record[name]))||!/^[a-f0-9]{32}$/.test(record.nonce??'')||!/^[a-f0-9]{64}$/.test(record.markerSha256??''))throw Error('FAN_BROWSER_SCRATCH_SCHEMA');
 const tempBase=scratchBase(),root=path.resolve(record.root);
 if(path.resolve(record.evidenceRoot)!==path.resolve(evidenceRoot)||path.resolve(record.tempBase)!==tempBase||path.dirname(root)!==tempBase||!/^ymcc-hud-[A-Za-z0-9]{6}$/.test(path.basename(root))||fs.realpathSync(root)!==root||fs.lstatSync(root).isSymbolicLink()||!fs.statSync(root).isDirectory()||record.ownershipKey!==key(evidenceRoot,root,record.nonce))throw Error('FAN_BROWSER_SCRATCH_OWNERSHIP');
 const file=path.join(root,markerName);if(fs.realpathSync(file)!==file||!fs.lstatSync(file).isFile()||fs.lstatSync(file).isSymbolicLink())throw Error('FAN_BROWSER_SCRATCH_MARKER');
 const bytes=fs.readFileSync(file),marker=JSON.parse(bytes.toString('utf8'));if(digest(bytes)!==record.markerSha256||marker.schemaVersion!==1||marker.nonce!==record.nonce||marker.root!==root||marker.evidenceRoot!==path.resolve(evidenceRoot))throw Error('FAN_BROWSER_SCRATCH_MARKER');
 return root;
}
const sameIdentity=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.birthtimeNs===b.birthtimeNs;
export function allocateScratch(evidenceRoot){
 if(!path.isAbsolute(evidenceRoot)||/[\0\r\n]/.test(evidenceRoot))throw Error('FAN_BROWSER_SCRATCH_EVIDENCE_ABSOLUTE');
 const tempBase=scratchBase(),nonce=crypto.randomBytes(16).toString('hex'),root=fs.mkdtempSync(path.join(tempBase,'ymcc-hud-'));
 const ownedRoot=fs.lstatSync(root,{bigint:true}),file=path.join(root,markerName);
 let ownedMarker;
 try{
  const marker=Buffer.from(JSON.stringify({schemaVersion:1,nonce,root,evidenceRoot:path.resolve(evidenceRoot)})+'\n');
  const fd=fs.openSync(file,'wx');
  try{ownedMarker=fs.fstatSync(fd,{bigint:true});fs.writeFileSync(fd,marker);}finally{fs.closeSync(fd);}
  const record={schemaVersion:1,kind:'owned-browser-scratch',root,tempBase,evidenceRoot:path.resolve(evidenceRoot),nonce,markerSha256:digest(marker),ownershipKey:key(evidenceRoot,root,nonce)};
  verifyScratch(record,evidenceRoot);
  return record;
 }catch(error){
  try{
   const current=fs.lstatSync(root,{bigint:true});
   if(scratchBase()!==path.dirname(root)||!current.isDirectory()||current.isSymbolicLink()||fs.realpathSync.native(root)!==root||!sameIdentity(current,ownedRoot))throw Error('FAN_BROWSER_SCRATCH_OWNERSHIP');
   if(ownedMarker){
    const currentMarker=fs.lstatSync(file,{bigint:true});
    if(!currentMarker.isFile()||currentMarker.nlink!==1n||fs.realpathSync.native(file)!==file)throw Error('FAN_BROWSER_SCRATCH_MARKER');
    // Windows path stat and handle stat can report different volume IDs.
    const markerFd=fs.openSync(file,'r');
    try{if(!sameIdentity(fs.fstatSync(markerFd,{bigint:true}),ownedMarker))throw Error('FAN_BROWSER_SCRATCH_MARKER');}
    finally{fs.closeSync(markerFd);}
    fs.unlinkSync(file);
   }
   // Never remove an unexpected entry that appeared before allocation committed.
   fs.rmdirSync(root);
  }catch(cleanupError){error.scratchCleanup={root,code:cleanupError.code??null,message:cleanupError.message};}
  throw error;
 }
}
export function scratchFor(record,evidenceRoot,label){const root=verifyScratch(record,evidenceRoot),name={'original-incompatible':'o','positive-v2':'p','negative-renderer':'n'}[label];if(!name)throw Error('FAN_BROWSER_SCRATCH_CASE');const child=path.join(root,name);fs.mkdirSync(child);if(fs.realpathSync(child)!==child||fs.lstatSync(child).isSymbolicLink())throw Error('FAN_BROWSER_SCRATCH_REPARSE');return child;}
export function cleanupScratch(record,evidenceRoot){
 const root=verifyScratch(record,evidenceRoot),marker=path.join(root,markerName),identity=fs.lstatSync(root,{bigint:true});
 function checkRoot(){
  if(scratchBase()!==path.dirname(root)||fs.realpathSync.native(root)!==root||!sameIdentity(fs.lstatSync(root,{bigint:true}),identity))throw Error('FAN_BROWSER_SCRATCH_OWNERSHIP');
 }
 // A locked child must not take away the ownership proof needed for a retry.
 for(const name of fs.readdirSync(root)){
  if(name===markerName)continue;
  checkRoot();verifyScratch(record,evidenceRoot);
  const child=path.join(root,name),entry=fs.lstatSync(child);
  if(entry.isSymbolicLink()||fs.realpathSync.native(child)!==child)throw Error('FAN_BROWSER_SCRATCH_REPARSE');
  fs.rmSync(child,{recursive:true,force:true,maxRetries:3,retryDelay:100});
 }
 checkRoot();verifyScratch(record,evidenceRoot);
 const bytes=fs.readFileSync(marker);
 if(digest(bytes)!==record.markerSha256)throw Error('FAN_BROWSER_SCRATCH_MARKER');
 fs.unlinkSync(marker);
 try{fs.rmdirSync(root);}catch(error){
  try{checkRoot();fs.writeFileSync(marker,bytes,{flag:'wx'});}catch(restoreError){error.markerRestoreError=restoreError;}
  throw error;
 }
 return{root,markerSha256:record.markerSha256,verifiedBeforeRemoval:true,cleaned:true};
}
