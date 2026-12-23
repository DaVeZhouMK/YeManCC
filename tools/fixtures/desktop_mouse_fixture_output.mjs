import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {calibrationFixtureChildEnvironment} from './hc_reviewed_calibration/toolchain.mjs';

export function withDesktopMouseFixtureOutput(root, explicit, prefix, run){
  const workspace=path.resolve(root,'../../..');
  assert.match(prefix,/^[a-zA-Z0-9_-]+$/,'Fixture prefix must be a single path segment');
  const scratch=path.join(workspace,'Temp');
  if(!explicit){
    checkedPath(scratch);
    fs.mkdirSync(scratch,{recursive:true});
    checkedPath(scratch);
  }
  const out=explicit ? freshOutput(explicit) : fs.mkdtempSync(path.join(scratch,prefix));
  try {
    return run(out);
  } finally {
    if(!explicit){
      assert.equal(path.dirname(checkedPath(out)),scratch,'Unexpected temporary output parent');
      fs.rmSync(out,{recursive:true});
      assert.ok(!fs.existsSync(out),'Temporary output was not removed');
    }
  }

  function checkedPath(value){
    const full=path.resolve(value),relative=path.relative(workspace,full);
    assert.ok(!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep),
      'Fixture output must stay inside the workspace');
    let current=full;
    for(;;){
      const entry=fs.lstatSync(current,{throwIfNoEntry:false});
      if(entry){
        assert.ok(entry.isDirectory()&&!entry.isSymbolicLink(),'Fixture output cannot be redirected');
        assert.equal(path.relative(current,fs.realpathSync(current)),'','Fixture output cannot be redirected');
      }
      if(!path.relative(workspace,current))break;
      current=path.dirname(current);
    }
    return full;
  }
  function freshOutput(value){
    const full=checkedPath(value);
    assert.ok(path.relative(workspace,full),'Fixture output cannot be the workspace root');
    fs.mkdirSync(full,{recursive:true});
    assert.deepEqual(fs.readdirSync(full),[],'Use an empty fixture output directory');
    return full;
  }
}

export function desktopMouseFixtureEnv(out, inherited=process.env){
  return calibrationFixtureChildEnvironment(out,inherited);
}

// Call only after the compiler has succeeded, in a fresh owned output.
export function pinMouseBuild(dir){
  return pinFixtureBuild(dir,['test.exe','test.obj'],'Mouse');
}

export function pinPolicyBuild(dir){
  return pinFixtureBuild(dir,['policy.exe','harness.obj'],'Policy');
}

function pinFixtureBuild(dir,names,label){
  const root=path.resolve(import.meta.dirname,'../../../../../Testing/YMCC/Evidence/Build/Sim');
  const relative=path.relative(root,dir);
  assert(!path.isAbsolute(relative)&&/^(Runs|Temp)[\\/][^\\/]+/.test(relative));
  const chunk=Buffer.allocUnsafe(64*1024);
  const stamps=new Map();
  function stamp(s){
    assert(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1n&&s.ino>0n&&s.size>0n&&s.size<=128n*1024n*1024n);
    return [s.ino,s.birthtimeNs,s.size,s.mtimeNs,s.ctimeNs].join('/');
  }
  function current(name){
    const file=path.join(dir,name),info=fs.lstatSync(file,{bigint:true});
    assert.equal(path.relative(file,fs.realpathSync.native(file)),'');
    const id=stamp(info);
    if(stamps.has(name))assert.equal(id,stamps.get(name),label+' build changed before cleanup');
    else stamps.set(name,id);
    return info;
  }
  function inspect(name){
    const info=current(name),bytes=Number(info.size),hash=createHash('sha256');
    const fd=fs.openSync(path.join(dir,name),'r');
    try{
      const verify=()=>assert.equal(stamp(fs.fstatSync(fd,{bigint:true})),stamps.get(name),label+' build changed during read');
      verify();
      for(let offset=0;offset<bytes;){
        const n=fs.readSync(fd,chunk,0,Math.min(chunk.length,bytes-offset),offset);
        assert(n>0,label+' short artifact read');
        hash.update(chunk.subarray(0,n));
        offset+=n;
      }
      verify();
    }finally{fs.closeSync(fd);}
    current(name);
    return {name,identity:[info.dev,info.ino,info.birthtimeNs].join('/'),bytes,sha256:hash.digest('hex')};
  }
  const files=names.map(inspect);
  return ()=>{
    for(const pin of files)assert.deepEqual(inspect(pin.name),pin,label+' build changed before cleanup');
    const receipt='build-hashes.json',encoded=JSON.stringify(files,null,2);
    fs.writeFileSync(path.join(dir,receipt),encoded,{flag:'wx'});
    assert.equal(inspect(receipt).sha256,createHash('sha256').update(encoded).digest('hex'));
    for(const name of names)current(name);
    for(const name of names){current(receipt);current(name);fs.unlinkSync(path.join(dir,name));}
    return files.reduce((sum,file)=>sum+file.bytes,0);
  };
}
