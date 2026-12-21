import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {bootFixtureOutputFile,fixtureOutputDirectory} from '../boot_modes_fixture/harness.mjs';

// Linking is the last consumer of the object. The EXE may have many callers.
export function pinBaselineBuild(out) {
  return pinBuild(out,'settings-baseline-native',['settings-baseline-native.obj']);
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
  if(kind==='fps1-native'||kind==='frame-native')return pinBuild(out,kind,[kind+'.obj']);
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
  const identity=file=>{
    const s=fs.lstatSync(file,{bigint:true});
    assert(s.isFile()&&s.nlink===1n&&s.size>0n,'Expected exclusive baseline artifact');
    return [s.dev,s.ino,s.birthtimeNs,s.size,s.mtimeNs,s.ctimeNs].join(':');
  };
  function inspect(name) {
    const file=bootFixtureOutputFile(fixtureOutputDirectory(dir),name);
    const id=identity(file),contents=fs.readFileSync(file);
    assert.equal(identity(file),id,'Baseline artifact changed during inspection');
    return {id,name,path:file,bytes:contents.length,sha256:createHash('sha256').update(contents).digest('hex')};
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
