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

export function pinMonitorBuild(out,kind) {
  if(kind==='reader'||kind==='publisher')return pinBuild(out,kind,[kind+'.obj'],kind+'-linked-artifacts.json');
  if(kind==='fps1-native'||kind==='frame-native')return pinBuild(out,kind,[kind+'.obj']);
  if(kind==='target')return pinBuild(out,kind,['target.obj','monitor_lossless_window_selftest.obj']);
  if(kind==='producer-time')return pinBuild(out,kind,['producer-time.obj']);
  throw Error('Unsupported monitor build');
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
  let removed=false;
  return {
    executableSha256:exe.sha256,
    releaseObject() {
      for(const obj of objects)check(obj);
      check(exe);
      const record=bootFixtureOutputFile(dir,receiptName);
      const rows=objects.map(receipt);
      const artifacts=rows.length===1?{object:rows[0]}:{objects:rows};
      fs.writeFileSync(record,JSON.stringify({stage:'linked',...artifacts,executable:receipt(exe)})+'\n',{flag:'wx'});
      for(const obj of objects){
        fixtureOutputDirectory(dir);
        assert.equal(identity(obj.path),obj.id,'Build object changed before removal');
        fs.unlinkSync(obj.path);
      }
      removed=true;
      return rows;
    },
    retire(keepExecutable) {
      assert(removed,'Baseline object not yet released');
      check(exe);
      for(const obj of objects)assert(!fs.lstatSync(obj.path,{throwIfNoEntry:false}),'Unexpected replacement object');
      if(!keepExecutable)fs.unlinkSync(exe.path);
      const retired=objects.length===1?{removedObject:receipt(objects[0])}:{removedObjects:objects.map(receipt)};
      return {...retired,executable:{...receipt(exe),retained:keepExecutable}};
    },
  };
}
