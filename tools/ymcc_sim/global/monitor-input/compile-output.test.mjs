import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {createFixtureCaseScratch} from '../../../boot_modes_fixture/harness.mjs';
import {compileMonitorObject,freshMonitorOutput} from './compile-output.mjs';

function fixture(t) {
  const owned=createFixtureCaseScratch('G:/YeManCC-Work/Testing/YMCC/Workspace');
  t.after(()=>owned.remove());
  return owned.root;
}

for(const stem of ['consumer','routing','evidence']){
  test(stem+' reclaims the linked private object, not a caller file',t=>{
    const root=fixture(t);
    const bytes=Buffer.alloc(9518754,7);
    const sentinel=path.join(root,stem+'.obj');
    fs.writeFileSync(sentinel,'caller',{flag:'wx'});
    const receipt=compileMonitorObject(root,stem,(obj,env)=>{
      assert.equal(path.dirname(path.resolve(obj)),env.TEMP);
      assert.equal(env.TMP,env.TEMP);
      assert.equal(path.dirname(env.TEMP),root);
      fs.writeFileSync(obj,bytes,{flag:'wx'});
      fs.writeFileSync(path.join(root,stem+'.exe'),'synthetic link output',{flag:'wx'});
      return {status:0};
    });
    assert.deepEqual(receipt,{name:stem+'.obj',bytes:bytes.length,
      sha256:createHash('sha256').update(bytes).digest('hex'),retained:false});
    assert.deepEqual(fs.readdirSync(root).sort(),[stem+'.exe',stem+'.obj']);
    assert.equal(fs.readFileSync(sentinel,'utf8'),'caller');
    assert.throws(()=>compileMonitorObject(root,stem,()=>assert.fail()),/MONITOR_EXECUTABLE_EXISTS/);
  });
}

for(const fault of ['compiler','timeout','no-exe','unexpected-file','replaced-root']){
  test('monitor object preserved: '+fault,t=>{
    const root=fixture(t);
    let file;
    assert.throws(()=>compileMonitorObject(root,'consumer',obj=>{
      file=obj;
      fs.writeFileSync(obj,'owned',{flag:'wx'});
      if(fault==='compiler')return {status:2};
      if(fault==='timeout')return {status:null,error:Error('ETIMEDOUT')};
      if(fault!=='no-exe')fs.writeFileSync(path.join(root,'consumer.exe'),'synthetic',{flag:'wx'});
      if(fault==='unexpected-file')fs.writeFileSync(obj+'.extra','other',{flag:'wx'});
      if(fault==='replaced-root'){
        fs.renameSync(path.dirname(obj),path.join(root,'original'));
        fs.mkdirSync(path.dirname(obj));
        fs.writeFileSync(obj,'replacement',{flag:'wx'});
      }
      return {status:0};
    }),/MONITOR_LINK_NOT_COMPLETE|ENOENT|MONITOR_UNEXPECTED_COMPILE_OUTPUT|replaced boot file scratch/);
    assert.equal(fs.readFileSync(file,'utf8'),fault==='replaced-root'?'replacement':'owned');
    if(fault==='replaced-root')assert.equal(fs.readFileSync(path.join(root,'original','consumer.obj'),'utf8'),'owned');
  });
}

test('missing, duplicate, reused and redirected output cannot start a monitor build',t=>{
  const root=fixture(t);
  const saved=process.env.YMCC_SIM_MANAGED_RUN;
  try{
    delete process.env.YMCC_SIM_MANAGED_RUN;
    const arg=['--evidence-dir',path.join(root,'out')];
    assert.throws(()=>freshMonitorOutput([]),/REQUIRED/);
    assert.throws(()=>freshMonitorOutput([...arg,...arg]),/DUPLICATE/);
    const out=freshMonitorOutput(arg);
    assert.throws(()=>freshMonitorOutput(arg),/Fresh fixture output/);
    const alias=path.join(root,'alias');
    fs.symlinkSync(out,alias,'junction');
    try{assert.throws(()=>freshMonitorOutput(['--evidence-dir',path.join(alias,'other')]),/ordinary directories/);}
    finally{fs.unlinkSync(alias);}
    assert.deepEqual(fs.readdirSync(out),[]);
    process.env.YMCC_SIM_MANAGED_RUN='G:/YeManCC-Work/Testing/YMCC/Evidence/Build/Sim/Runs/synthetic';
    assert.throws(()=>freshMonitorOutput(['--evidence-dir',path.join(root,'escape')]),/OUTSIDE_MANAGED_RUN/);
  }finally{
    if(saved===undefined)delete process.env.YMCC_SIM_MANAGED_RUN;
    else process.env.YMCC_SIM_MANAGED_RUN=saved;
  }
});
