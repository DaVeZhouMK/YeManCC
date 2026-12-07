import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

function resolveEvidence(output, name, allowExisting){
 const repo=fs.realpathSync(fileURLToPath(new URL('../../',import.meta.url)));
 const checkout=path.dirname(repo),mainline=path.dirname(checkout);
 const workspace=path.basename(checkout).toLowerCase()==='yemancc-source'&&path.basename(mainline).toLowerCase()==='mainline'
  ?path.dirname(mainline):repo;
 const requested=path.resolve(output),parent=fs.realpathSync(path.dirname(requested));
 const relative=path.relative(workspace,parent);
 assert(relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative),'evidence output must stay within the workspace');
 const directory=path.join(parent,path.basename(requested));
 const existing=fs.lstatSync(directory,{throwIfNoEntry:false});
 if(existing){
  assert(allowExisting,'evidence output directory already exists');
  assert(existing.isDirectory()&&!existing.isSymbolicLink()&&fs.realpathSync(directory)===directory,'evidence output must be a plain directory');
 }
 const file=path.join(directory,name);
 assert(!fs.lstatSync(file,{throwIfNoEntry:false}),'evidence report already exists');
 return {directory,file,existing:!!existing};
}

export function preparePerformanceEvidence(output,name,{allowExisting=false}={}){
 if(output===undefined)return undefined;
 const selected=resolveEvidence(output,name,allowExisting);
 return report=>{
  assert.deepEqual(resolveEvidence(output,name,allowExisting),selected,'evidence destination changed during the run');
  if(!selected.existing)fs.mkdirSync(selected.directory);
  fs.writeFileSync(selected.file,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 };
}
