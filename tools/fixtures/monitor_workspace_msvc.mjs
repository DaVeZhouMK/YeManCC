import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {bootFixtureChildEnvironment,displayOwnerDirectory} from '../boot_modes_fixture/harness.mjs';

// Existing offline toolchain used by the monitor control-feed fixture.
// Its location is read-only; it is not the parent of build outputs.
const workspace=path.resolve('G:/YeManCC-Work');
export function workspaceMsvcRoot(){
  const preferred=displayOwnerDirectory(path.join(workspace,'Environment/Toolchains/SleepSdk6'));
  // An incomplete/redirected installation must never silently mix SDKs.
  const root=fs.lstatSync(preferred,{throwIfNoEntry:false})?preferred:path.join(workspace,'Temp/SleepSdk6');
  directory(root);
  directory(path.join(root,'vc'));
  directory(path.join(root,'sdk'));
  return root;
}
function directory(name){
  const dir=displayOwnerDirectory(name);
  assert(fs.lstatSync(dir).isDirectory(),'Monitor tool directory missing');
  return dir;
}
function executable(file){
  directory(path.dirname(file));
  assert(fs.lstatSync(file).isFile()&&!path.relative(file,fs.realpathSync.native(file)),'Redirected monitor compiler tool');
  return file;
}
export function monitorWorkspaceMsvc(work,{compiler,include,lib}={}){
  const tools=workspaceMsvcRoot();
  const vc=executable(path.resolve(compiler||path.join(tools,'vc/bin/Hostx64/x64/cl.exe')));
  const bin=path.dirname(vc);
  executable(path.join(bin,'link.exe'));
  const sdk=path.join(tools,'sdk');
  const folders=(provided,defaults)=>(provided?provided.split(';').filter(Boolean):defaults)
    .map(p=>directory(path.resolve(p))).join(';');
  const env=bootFixtureChildEnvironment(work);
  for(const key of Object.keys(env))if(/^(path|libpath|include|lib)$/i.test(key))delete env[key];
  env.PATH=[bin,path.join(process.env.SystemRoot||'C:/Windows','System32')].join(';');
  env.INCLUDE=folders(include,[path.join(bin,'../../../include'),
    ...['ucrt','shared','um','winrt','cppwinrt'].map(p=>path.join(sdk,'Include/10.0.26100.0',p))]);
  env.LIB=folders(lib,[path.join(bin,'../../../lib/x64'),
    ...['ucrt','um'].map(p=>path.join(sdk,'Lib/10.0.26100.0',p,'x64'))]);
  env.VSCMD_SKIP_SENDTELEMETRY='1';
  return {vc,env};
}

// In-memory only. Re-enumerate after the run: rehashing the original list
// alone would miss a new header or library earlier in the search order.
export function workspaceSdkInventory(base,roots,deadline){
  const root=directory(base);
  assert(path.relative(workspace,root)&&!path.relative(workspace,root).startsWith('..')&&
    !path.isAbsolute(path.relative(workspace,root)),'COLD_RETURN_UNSAFE_SDK_ROOT');
  const buffer=Buffer.allocUnsafe(256*1024);
  function hash(file){
    const fd=fs.openSync(file,'r');
    try{
      const stat=fs.fstatSync(fd);
      assert(stat.isFile()&&stat.size<=128*1024**2,'COLD_RETURN_SDK_BUDGET');
      const sum=createHash('sha256');
      for(let left=stat.size;left;){
        deadline(1,'sdk-hash');
        const n=fs.readSync(fd,buffer,0,Math.min(left,buffer.length),null);
        assert(n,'COLD_RETURN_SDK_TRUNCATED');
        sum.update(buffer.subarray(0,n));
        left-=n;
      }
      assert(!fs.readSync(fd,buffer,0,1,null),'COLD_RETURN_SDK_GREW');
      return sum.digest('hex');
    }finally{fs.closeSync(fd);}
  }
  function scan(){
    const files=new Map(),dirs=new Set();
    let bytes=0;
    function visit(dir,depth){
      const rel=path.relative(root,dir);
      assert(depth<32&&rel&&!rel.startsWith('..')&&!path.isAbsolute(rel)&&
        !path.relative(dir,directory(dir)),'COLD_RETURN_UNSAFE_SDK_ROOT');
      assert(!dirs.has(dir)&&dirs.size<50000,'COLD_RETURN_SDK_DIRECTORY_BUDGET');
      dirs.add(dir);
      const stream=fs.opendirSync(dir);
      try{
        for(let entry;(entry=stream.readSync());){
          deadline(1,'sdk-scan');
          const file=path.join(dir,entry.name);
          if(entry.isDirectory()){visit(file,depth+1);continue;}
          const stat=fs.lstatSync(file);
          assert(stat.isFile()&&!stat.isSymbolicLink()&&!path.relative(file,fs.realpathSync.native(file)),
            'COLD_RETURN_UNSAFE_SDK_FILE');
          bytes+=stat.size;
          assert(bytes<=4*1024**3&&files.size<50000,'COLD_RETURN_SDK_BUDGET');
          const key=file.toLowerCase();
          assert(!files.has(key),'COLD_RETURN_SDK_DUPLICATE');
          files.set(key,{path:file,sha256:hash(file)});
        }
      }finally{stream.closeSync();}
    }
    for(const dir of roots)visit(dir,0);
    return {files,dirs,bytes};
  }
  const initial=scan();
  return {...initial,hash,verify(){
    const current=scan();
    assert.deepEqual(current.dirs,initial.dirs,'Workspace SDK directory drift');
    assert.equal(current.files.size,initial.files.size,'Workspace SDK file count drift');
    for(const [key,item] of initial.files)
      assert.deepEqual(current.files.get(key),item,'Workspace SDK drift: '+item.path);
  }};
}
