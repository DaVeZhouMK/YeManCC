import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const windowsDevice=/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$)(\.|$)/i;
function childOf(base,directory){
 const relative=path.relative(base,directory);
 return !!relative&&relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative);
}
function resolveEvidence(output,name,{allowExisting,createParents}){
 const repo=fs.realpathSync(fileURLToPath(new URL('../../',import.meta.url)));
 const checkout=path.dirname(repo),mainline=path.dirname(checkout);
 const workspace=path.basename(checkout).toLowerCase()==='yemancc-source'&&path.basename(mainline).toLowerCase()==='mainline'
  ?path.dirname(mainline):repo;
 if(process.platform==='win32'){
  const prefix=path.parse(output).root;
  assert(!prefix||/^[A-Za-z]:[/\\]$/.test(prefix),'unsupported evidence path root');
  assert(output.slice(prefix.length).split(/[\\/]/).every(part=>part&&!/[ .]$/.test(part)&&!/[<>:"|?*\x00-\x1f]/.test(part)&&
   !windowsDevice.test(part)),'unsupported evidence path segment');
 }
 const directory=path.resolve(output);
 assert(childOf(workspace,directory),'evidence output must stay within the workspace');
 let managed;
 if(process.platform==='win32'&&!path.relative('G:/YeManCC-Work',workspace)){
  const base=path.join(workspace,'Testing/YMCC/Evidence/Build/Sim');
  const runs=path.join(base,'Runs');
  const run=process.env.YMCC_SIM_MANAGED_RUN;
  if(run){
   managed=path.resolve(run);
   assert(path.isAbsolute(run)&&!path.relative(runs,path.dirname(managed))&&
    fs.lstatSync(managed,{throwIfNoEntry:false})?.isDirectory(),'FIXTURE_STORAGE_INVALID_RUN');
   assert(childOf(managed,directory),'FIXTURE_STORAGE_OUTPUT_ESCAPE');
  }else assert(childOf(runs,directory)||childOf(path.join(base,'Temp'),directory),'FIXTURE_STORAGE_OUTPUT_ESCAPE');
 }
 let closest;
 for(let entry=directory;;entry=path.dirname(entry)){
  const stat=fs.lstatSync(entry,{bigint:true,throwIfNoEntry:false});
  if(stat){
   assert(stat.isDirectory()&&!stat.isSymbolicLink()&&path.relative(entry,fs.realpathSync.native(entry))==='',
    'evidence output must be a plain directory without junctions or symlinks');
   closest??={path:entry,dev:stat.dev,ino:stat.ino};
  }
  if(entry===path.dirname(entry))break;
 }
 const existing=closest.path===directory;
 assert(!existing||allowExisting,'evidence output directory already exists');
 assert(createParents||existing||closest.path===path.dirname(directory),'evidence output parent must exist');
 const file=path.join(directory,name);
 assert(!fs.lstatSync(file,{throwIfNoEntry:false}),'evidence report already exists');
 return {directory,file,existing,closest,managed};
}

export function preparePerformanceEvidence(output,name,{allowExisting=false,createParents=false,compact=false}={}){
 if(output===undefined)return undefined;
 assert(typeof output==='string'&&output.length>0,'evidence output directory required');
 assert(/^[a-z0-9][a-z0-9_.-]*\.json$/i.test(name)&&!windowsDevice.test(name),'invalid evidence report name');
 const options={allowExisting,createParents};
 const selected=resolveEvidence(output,name,options);
 return report=>{
  const text=JSON.stringify(report,null,compact?0:2)+'\n';
  assert(Buffer.byteLength(text)<=16*1024*1024,'FIXTURE_STORAGE_FILE_BYTES: '+name);
  assert.deepEqual(resolveEvidence(output,name,options),selected,'evidence destination changed during the run');
  if(!selected.existing){
   if(createParents)fs.mkdirSync(path.dirname(selected.directory),{recursive:true});
   fs.mkdirSync(selected.directory);
   resolveEvidence(output,name,{allowExisting:true,createParents:false});
  }
  fs.writeFileSync(selected.file,text,{flag:'wx'});
 };
}
