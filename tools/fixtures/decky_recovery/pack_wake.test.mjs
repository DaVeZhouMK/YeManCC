// Offline fault injection. Only the synthetic receipt is stubbed; both ZIPs use real files.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {withHwinfoFixtureOutput} from '../hwinfo_fixture_output.mjs';

const probe=String.raw`
import os,runpy,json,zipfile
from pathlib import Path
from unittest.mock import patch
g=runpy.run_path('tools/fixtures/decky_recovery/pack_wake.py')['pack'].__globals__
base=Path(os.environ['TEMP'])
assert base.parent==g['SIM']/'Temp'
for case in ('second','first','foreign','shortened','ok'):
    owner=base/case
    src=owner/'native'
    for name in g['STEPS']:(src/name).mkdir(parents=True)
    (src/'late-wake'/'sample').write_bytes(b'test')
    folder=owner/'menu-native'
    folder.mkdir()
    for ext in ('.obj','.exe'):(folder/('native-menu-continuation'+ext)).write_bytes(b'compiler')
    raw=json.dumps(dict(steps=[dict(name='menu-native',argv=[str(folder)])])).encode()
    result=owner/'result.json'
    result.write_bytes(raw)
    g['completed']=lambda key:(src,result,raw)
    sync=os.fsync
    calls=[]
    def inject(fd):
        calls.append(fd)
        if case=='shortened' and len(calls)==2:
            with (src/'native-cases.zip').open('r+b') as f:f.truncate(17)
            raise OSError('fixture')
        if case=='foreign' and len(calls)==2:
            with (src/'native-cases.zip').open('ab') as f:f.write(b'foreign')
            raise OSError('fixture')
        if (case=='first' and len(calls)==1) or (case=='second' and len(calls)==2):raise OSError('fixture')
        sync(fd)
    with patch.object(os,'fsync',inject):
        try:g['pack']('case')
        except OSError as e:assert str(e)=='fixture' and case!='ok'
        else:assert case=='ok'
    a,b=src/'native-cases.zip',owner/'compiler-artifacts.zip'
    print(case,a.stat().st_size,b.stat().st_size if b.exists() else None)
    if case=='ok':
        assert not list(folder.iterdir()) and list(src.iterdir())==[a]
        for f in (a,b):
            with zipfile.ZipFile(f) as z:assert z.testzip() is None
    else:
        assert len(list(folder.iterdir()))==2 and (src/'late-wake'/'sample').read_bytes()==b'test'
        if case=='shortened':assert a.stat().st_size==17
        elif case=='foreign':assert a.read_bytes().endswith(b'foreign')
        else:assert not a.stat().st_size
        assert not b.exists() or not b.stat().st_size
`;

test('Decky wake archive pair preserves changed files and retires only after readback', async()=>{
    assert(!process.env.YMCC_SIM_MANAGED_RUN,'Standalone control only');
    let scratch, uncertain=false;
    await withHwinfoFixtureOutput(null,'native-scratch',(dir,env)=>{
        scratch=dir;
        const python=path.resolve('../../../Environment/Toolchains/python-embed/3.13.17/python.exe');
        uncertain=true;
        const child=spawnSync(python,['-I','-B','-'],{env,input:probe,encoding:'utf8',windowsHide:true,timeout:30000});
        uncertain=!!child.error||!!child.signal||!Number.isInteger(child.status);
        assert.ifError(child.error);
        assert.equal(child.status,0,child.stdout+child.stderr);
        assert.deepEqual(child.stdout.trim().split(/\r?\n/).map(line=>line.split(' ')[0]),
            ['second','first','foreign','shortened','ok']);
    },{retainScratch:()=>uncertain});
    assert(!fs.existsSync(scratch));
});
