import assert from 'node:assert/strict';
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
