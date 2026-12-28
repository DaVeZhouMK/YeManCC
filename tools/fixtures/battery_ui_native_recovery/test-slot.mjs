import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

// Do not inherit the OS temp drive. Exclusive creation prevents reuse after
// interruption and keeps independent test files safe under node --test.
export function testSlot(t,kind){
  assert(['source','binding','loader'].includes(kind));
  const parent=path.resolve('G:/YeManCC-Work/Testing/YMCC/Workspace');
  const root=path.join(parent,'battery-ui-'+kind+'-single');
  function pin(dir){
    const s=fs.lstatSync(dir,{bigint:true});
    assert(s.isDirectory()&&!s.isSymbolicLink()&&s.ino>0n&&
      path.relative(dir,fs.realpathSync.native(dir))==='','Unexpected test directory');
    return [s.dev,s.ino,s.birthtimeNs];
  }
  assert.equal(process.platform,'win32');
  const owner=pin(parent);
  fs.mkdirSync(root);
  const created=pin(root);
  t.after(()=>{
    assert.deepEqual(pin(parent),owner);
    assert.deepEqual(pin(root),created);
    // Binding tests include local junctions. Never descend into them.
    const pending=[root];
    let count=0,bytes=0;
    while(pending.length){
      const dir=pending.pop();
      for(const name of fs.readdirSync(dir)){
        const file=path.join(dir,name),s=fs.lstatSync(file);
        assert(++count<=512,'Unexpected test slot entry count');
        if(s.isSymbolicLink()){
          const target=fs.realpathSync.native(file);
          assert(target.toLowerCase().startsWith(root.toLowerCase()+path.sep));
        }else if(s.isDirectory())pending.push(file);
        else{
          assert(s.isFile()&&s.nlink===1);
          bytes+=s.size;
          assert(bytes<=4*1024*1024,'Unexpected test slot size');
        }
      }
    }
    assert.deepEqual(pin(root),created);
    fs.rmSync(root,{recursive:true,force:false});
  });
  // Avoid reusing Node's resolved junction cache between cases.
  const leaf=path.join(root,createHash('sha256').update(t.name).digest('hex').slice(0,16));
  fs.mkdirSync(leaf);
  return leaf;
}
