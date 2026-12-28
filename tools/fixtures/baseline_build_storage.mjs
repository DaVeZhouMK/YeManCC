import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {bootFixtureOutputFile,fixtureOutputDirectory} from '../boot_modes_fixture/harness.mjs';

// Linking is the last consumer of the object. The EXE may have many callers.
export function pinMotionProcessorBuild(out,program,debug=false) {
  assert(['controller_motion_processor','controller_motion_session','standalone','mutant'].includes(program));
  const names=['harness.obj'];
  if(debug){
    for(const name of ['compiler.pdb',program+'.pdb']){
      if(fs.lstatSync(path.join(out,name),{throwIfNoEntry:false}))names.push(name);
    }
  }
  return pinBuild(out,program,names);
}

export function pinShortcutBuild(out) {
  return pinBuild(out,'input-shortcut-real-route.fixture',['input-shortcut-real-route.fixture.obj']);
}

export function pinInputFrameBuild(out) {
  return pinBuild(out,'fixture',['fixture.obj']);
}

export function pinReturnProcessBuild(out) {
  return pinBuild(out,'ProcessIdentityFixture',['fixture.obj']);
}

export function pinPhysicalPathBuild(out) {
  return pinBuild(out,'PhysicalPathFixture',['fixture.obj','PhysicalPathFixture.lib','PhysicalPathFixture.exp']);
}

export function pinPnpAbsenceBuild(out) {
  return pinBuild(out,'PnpAbsenceFixture',['fixture.obj','PnpAbsenceFixture.lib','PnpAbsenceFixture.exp']);
}

export function pinReturnSessionBuild(out) {
  return pinBuild(out,'SessionFixture',['fixture.obj']);
}

export function pinReturnExportBuild(out) {
  return pinBuild(out,'ExportFixture',['fixture.obj']);
}

export function pinReturnRecordBuild(out) {
  return pinBuild(out,'RecordFixture',['fixture.obj']);
}

export function pinColdReturnBuild(out) {
  return pinBuild(out,'ColdExecutionFixture',['fixture.obj']);
}

export function pinMotionConsumerBuild(out) {
  const files=['consumer.obj'];
  if(fs.lstatSync(path.join(out,'consumer.pdb'),{throwIfNoEntry:false}))files.push('consumer.pdb');
  return pinBuild(out,'consumer',files);
}

export function pinEarlyStartBuild(out) {
  return pinBuild(out,'consumer',['consumer.obj']);
}

export function pinBaselineBuild(out) {
  return pinBuild(out,'settings-baseline-native',['settings-baseline-native.obj']);
}

export function pinOemRecordingBuild(out) {
  return pinBuild(out,'oem-recording',['oem-recording.obj']);
}

export function pinOemPreviewBuild(out) {
  return pinBuild(out,'oem-native-fixture',['oem-native-fixture.obj']);
}

export function pinLogSnapshotBuild(out) {
  return pinBuild(out,'check',['check.obj']);
}

export function pinInventoryProbeBuild(out) {
  return pinBuild(out,'probe',['probe.obj']);
}

export function pinActivationBuild(out) {
  return pinBuild(out,'activation',['activation.obj']);
}

export function pinMonitorBuild(out,kind) {
  if(kind==='reader'||kind==='publisher')return pinBuild(out,kind,[kind+'.obj'],kind+'-linked-artifacts.json');
  if(kind==='fps1-native'||kind==='frame-native'||kind==='detail-bounds'||kind==='snapshot-envelope'||kind==='control')return pinBuild(out,kind,[kind+'.obj']);
  if(kind==='target')return pinBuild(out,kind,['target.obj','monitor_lossless_window_selftest.obj']);
  if(kind==='producer-time')return pinBuild(out,kind,['producer-time.obj']);
  throw Error('Unsupported monitor build');
}

export function pinTransitionBuild(out,name) {
  assert.match(name,/^(Release|Checked)-[a-z]+(?:-[a-z]+)*$/);
  return pinBuild(out,name,[name+'.obj'],name+'-linked-artifacts.json');
}

function pinBuild(out,program,names,receiptName='linked-artifacts.json') {
  const dir=fixtureOutputDirectory(out);
  // Hash one bounded chunk at a time, including the last partial read.
  // An object may be tens of MiB; never allocate its full size for each check.
  const buffer=Buffer.allocUnsafe(64*1024);
  const stamp=s=>{
    assert(s.isFile()&&s.nlink===1n&&s.ino!==0n&&s.size>0n&&s.size<=BigInt(Number.MAX_SAFE_INTEGER),
      'Expected exclusive baseline artifact');
    return [s.ino,s.birthtimeNs,s.size,s.mtimeNs,s.ctimeNs].join(':');
  };
  const identity=file=>{
    const s=fs.lstatSync(file,{bigint:true});
    return s.dev+':'+stamp(s);
  };
  function inspect(name) {
    const file=bootFixtureOutputFile(fixtureOutputDirectory(dir),name);
    const stat=fs.lstatSync(file,{bigint:true}),expected=stamp(stat);
    const id=stat.dev+':'+expected,bytes=Number(stat.size);
    const hash=createHash('sha256'),fd=fs.openSync(file,'r');
    try{
      // Windows may report dev=0 for paths but a volume ID for descriptors.
      const checkHandle=()=>assert.equal(stamp(fs.fstatSync(fd,{bigint:true})),expected,'Baseline artifact changed during inspection');
      checkHandle();
      for(let offset=0;offset<bytes;){
        const n=fs.readSync(fd,buffer,0,Math.min(buffer.length,bytes-offset),offset);
        assert(n>0,'Baseline artifact changed: short read');
        hash.update(buffer.subarray(0,n));
        offset+=n;
      }
      checkHandle();
    }finally{fs.closeSync(fd);}
    assert.equal(identity(file),id,'Baseline artifact changed during inspection');
    return {id,name,path:file,bytes,sha256:hash.digest('hex')};
  }
  const objects=names.map(inspect),exe=inspect(program+'.exe');
  const receipt=({path,bytes,sha256})=>({path,bytes,sha256});
  const check=pin=>assert.deepEqual(inspect(pin.name),pin,'Baseline artifact changed: '+pin.name);
  let removed=false, recordPin;
  const rows=objects.map(receipt);
  const artifacts=rows.length===1?{object:rows[0]}:{objects:rows};
  const encoded=JSON.stringify({stage:'linked',...artifacts,executable:receipt(exe)})+'\n';
  function prepare() {
    for(const obj of objects)check(obj);
    check(exe);
    const record=bootFixtureOutputFile(dir,receiptName);
    fs.writeFileSync(record,encoded,{flag:'wx'});
    const pin=inspect(receiptName);
    assert.equal(pin.sha256,createHash('sha256').update(encoded).digest('hex'),'Linked receipt readback mismatch');
    recordPin=pin;
  }
  function validate(){
    assert(recordPin&&!removed,'Expected pending linked receipt');
    check(recordPin);
    for(const obj of objects)assert.equal(identity(obj.path),obj.id,'Build object changed before removal');
    assert.equal(identity(exe.path),exe.id,'Executable changed before object removal');
  }
  function commit(){
    validate();
    for(const obj of objects){
      fixtureOutputDirectory(dir);
      assert.equal(identity(obj.path),obj.id,'Build object changed before removal');
      fs.unlinkSync(obj.path);
    }
    removed=true;
    return rows;
  }
  const build={
    executableSha256:exe.sha256,
    releaseObject() {
      prepare();
      return commit();
    },
    retire(keepExecutable) {
      assert(removed,'Baseline object not yet released');
      check(recordPin);
      check(exe);
      for(const obj of objects)assert(!fs.lstatSync(obj.path,{throwIfNoEntry:false}),'Unexpected replacement object');
      if(!keepExecutable)fs.unlinkSync(exe.path);
      const retired=objects.length===1?{removedObject:receipt(objects[0])}:{removedObjects:objects.map(receipt)};
      return {...retired,executable:{...receipt(exe),retained:keepExecutable}};
    },
  };
  pendingBuilds.set(build,{prepare,validate,commit});
  return build;
}

const pendingBuilds=new WeakMap();
export function releaseLinkedBatch(builds){
  // No destructive action until every receipt has been published and re-read.
  // Recheck each pair immediately before unlink; this is not a filesystem transaction.
  const pending=builds.map(build=>pendingBuilds.get(build));
  assert(pending.length&&pending.every(Boolean)&&new Set(pending).size===pending.length,'Invalid linked batch');
  for(const item of pending)item.prepare();
  for(const item of pending)item.validate();
  for(const item of pending)item.commit();
}

export function motionCompiler({spawnSync,retained,logged,success}){
  let retiredBytes=0,retiredPairs=0,symbolBytes=0,symbolFiles=0;
  function compile(argv,log,cwd,env,executable) {
    const debug=!retained&&argv.includes('/Zi');
    if(debug){
      // Never claim symbols already present before this invocation.
      const dir=fixtureOutputDirectory(cwd);
      for(const leaf of ['compiler.pdb',path.basename(executable,'.exe')+'.pdb']){
        assert(!fs.lstatSync(bootFixtureOutputFile(dir,leaf),{throwIfNoEntry:false}),'Pre-existing motion debug symbols');
      }
    }
    const result=spawnSync('cl.exe',argv,{cwd,env,windowsHide:true,encoding:'utf8',timeout:180000,maxBuffer:4*1024*1024});
    success(logged(log,result),log);
    if(retained)return null;
    const program=path.basename(executable,'.exe');
    assert.equal(path.resolve(executable),path.resolve(cwd,program+'.exe'));
    const build=pinMotionProcessorBuild(cwd,program,debug);
    build.releaseObject();
    return build;
  }
  function finish(build) {
    if(!build)return;
    const receipt=build.retire(false);
    const [removedObject,...symbols]=receipt.removedObjects??[receipt.removedObject];
    const {executable}=receipt;
    for(const symbol of symbols){
      symbolBytes+=symbol.bytes;
      symbolFiles++;
    }
    retiredBytes+=removedObject.bytes+executable.bytes;
    retiredPairs++;
  }
  function verify(expected){
    if(retained)return;
    assert.equal(retiredPairs,expected,'Incomplete motion build cleanup');
    console.log('Motion retired symbols='+symbolFiles+' bytes='+symbolBytes);
    console.log('Motion retired pairs='+retiredPairs+' bytes='+retiredBytes);
  }
  return {compile,finish,verify};
}
