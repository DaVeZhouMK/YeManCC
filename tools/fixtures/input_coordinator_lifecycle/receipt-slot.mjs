import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

// Exclusive creation, no random fallback. The caller retires only its known
// receipt files and empty directories after checking every ancestor.
export function receiptSlot(kind){
 assert(['pc-return-record','pc-return-control','ps-exit-receipt'].includes(kind));
 const base=path.resolve(import.meta.dirname,'../../../../../../Testing/YMCC/Workspace');
 assert.equal(path.relative('G:/YeManCC-Work/Testing/YMCC/Workspace',base),'');
 const root=path.join(base,kind+'-single');
 const identity=dir=>{
  const s=fs.lstatSync(dir,{bigint:true});
  assert(s.isDirectory()&&!s.isSymbolicLink()&&s.ino>0n&&
         path.relative(dir,fs.realpathSync.native(dir))==='','Receipt directory redirected');
  return [s.dev,s.ino,s.birthtimeNs];
 };
 const dirs=new Map([[base,identity(base)]]);
 function check(){
  for(const [dir,id] of dirs)assert.deepEqual(identity(dir),id,'Receipt directory changed');
 }
 function create(dir){
  assert(dirs.size<4&&dirs.has(path.dirname(dir))&&dir===path.resolve(dir));
  check();
  fs.mkdirSync(dir);
  dirs.set(dir,identity(dir));
  assert.deepEqual(fs.readdirSync(dir),[]);
 }
 create(root);
 return {root,create:dir=>{assert.notEqual(path.dirname(dir),base);create(dir);},check};
}
