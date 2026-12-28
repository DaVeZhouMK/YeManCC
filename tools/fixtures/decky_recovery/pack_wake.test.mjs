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
import io,hashlib
for length in (0,65535,65536,65537,131073):
    data=b'a'*length
    sink=io.BytesIO()
    assert g['bounded_digest'](io.BytesIO(data),length,sink)==hashlib.sha256(data).hexdigest()
    assert sink.getvalue()==data
    for change in (-1,1):
        if not length and change<0:continue
        src=io.BytesIO(b'x'*(length+change))
        sink=io.BytesIO()
        try:g['bounded_digest'](src,length,sink)
        except ValueError as error:
            assert str(error)==('wake input grew' if change>0 else 'wake input shortened')
        else:raise AssertionError('resized input accepted')
        assert src.tell()<=length+1 and sink.tell()<=length
for case in ('second','first','foreign','shortened','late-native','late-compiler','late-result','simulation','ok'):
    owner=base/case
    src=owner/'native'
    for name in g['STEPS']:(src/name).mkdir(parents=True)
    for name in g['STEPS']:
        leaf={'classifier':'JOIN-RESULT.json','broadcast':'broadcast-suite-result.json'}.get(name,
              'receipt.json' if name in ('late-wake','negative','timeout') else 'wake-recovery-selftest.log')
        (src/name/leaf).write_bytes(b'test')
    folder=owner/'menu-native'
    folder.mkdir()
    for ext in ('.obj','.exe'):(folder/('native-menu-continuation'+ext)).write_bytes(b'compiler')
    steps=[dict(name='menu-native',argv=[str(folder)])]
    for name in ('steam-parent','steam-terminal'):
        sub=owner/name
        sub.mkdir()
        for ext in ('.obj','.exe'):(sub/('Fixture'+ext)).write_bytes(b'fixture')
        steps.append(dict(name=name,argv=[str(sub)]))
    pins={file.relative_to(src).as_posix():g['sha'](file) for file in src.glob('*/*')}
    steps.append(dict(name='steam-first-binding',argv=[str(owner/'steam-first-binding')]))
    binding={}
    for leaf in runpy.run_path('tools/decky_recovery_suite.py')['BINDING_FILES']:
        file=owner/leaf
        file.parent.mkdir(exist_ok=True,parents=True)
        file.write_bytes(b'binding')
        binding[leaf]=g['sha'](file)
    report=dict(steps=steps,wakeEvidence=pins,bindingFiles=binding)
    disk=None
    if case in ('ok','late-result'):
        disk={}
        (owner/'disk-contract').mkdir()
        for leaf in ('disk-contract/check.exe','disk-contract/steam_disk_contract.obj'):
            target=owner/leaf
            target.write_bytes(b'private reader')
            disk[leaf]=g['sha'](target)
        steps.append(dict(name='steam-disk',status='PASS',exit=0))
        report.update(diskFiles=disk,nativeDiskCompatibility='MATCHED')
        for leaf in disk:
            target=owner/leaf
            target.write_bytes(b'changed reader')
            try:g['pack_compilers'](owner/'result.json',json.dumps(report).encode())
            except ValueError as e:assert 'disk-contract artifact changed' in str(e)
            else:raise AssertionError('disk artifact drift accepted')
            target.write_bytes(b'private reader')
    raw=json.dumps(report).encode()
    result=owner/'result.json'
    result.write_bytes(raw)
    g['completed']=lambda key:(src,result,raw)
    if case=='ok':
        for name in g['STEPS']:
            file=next((src/name).iterdir())
            file.write_bytes(b'')
            try:g['pack']('case')
            except ValueError as error:assert str(error)=='empty wake step'
            else:raise AssertionError('empty step accepted')
            file.write_bytes(b'test')
            alt=file.with_name('unrelated')
            file.rename(alt)
            try:g['pack']('case')
            except ValueError as error:assert str(error)=='missing wake evidence'
            else:raise AssertionError('unrelated receipt accepted')
            alt.rename(file)
            assert not (src/'native-cases.zip').exists() and not (owner/'compiler-artifacts.zip').exists()
        for name in pins:
            file=src/name
            file.write_bytes(b'edit')
            try:g['pack']('case')
            except ValueError as error:assert str(error)=='wake evidence changed after step'
            else:raise AssertionError('same-length change accepted')
            file.write_bytes(b'test')
        for leaf in binding:
            file=owner/leaf
            file.write_bytes(b'changed')
            try:g['pack_compilers'](result,raw)
            except ValueError as e:assert 'first-binding artifact changed' in str(e)
            else:raise AssertionError('binding drift accepted')
            file.write_bytes(b'binding')
        for index in range(3):
            reduced=json.dumps(dict(steps=steps[:index]+steps[index+1:])).encode()
            try:g['pack_compilers'](result,reduced)
            except ValueError as error:assert 'missing wake compiler step' in str(error)
            else:raise AssertionError('partial compiler pair accepted')
        original=g['write_member']
        for leaf in ('native-menu-continuation.obj','receipt.json'):
            def drift(archive,file,name,snapshot):
                if file.name==leaf:
                    snapshot=(*snapshot[:3],'0'*64)
                return original(archive,file,name,snapshot)
            with patch.dict(g,write_member=drift):
                try:g['pack']('case')
                except ValueError as e:assert str(e)=='wake member content changed'
                else:raise AssertionError('changed member published')
            assert not (src/'native-cases.zip').exists() and not (owner/'compiler-artifacts.zip').exists()
            assert len(list(folder.iterdir()))==2 and (src/'late-wake'/'receipt.json').read_bytes()==b'test'
    if case in ('ok','simulation'):
        # Measure both actual ZIPs including their central directories without publishing.
        compiler_size=g['pack_compilers'](result,raw)[0]
        measured=[]
        def measure(target,buffer):
            measured.append(buffer.getbuffer().nbytes)
            raise RuntimeError('measurement only')
        with patch.dict(g,publish=measure):
            try:g['pack']('case')
            except RuntimeError as error:assert str(error)=='measurement only'
            else:raise AssertionError('unexpected publication')
        assert len(measured)==1
        combined=compiler_size+measured[0]
        assert combined<=g['MAX_PACKED']==16*1024**2
        with patch.dict(g,MAX_PACKED=combined-1):
            try:g['pack']('case')
            except ValueError as error:assert 'combined 16 MiB budget' in str(error)
            else:raise AssertionError('one-byte overflow admitted')
        assert not (src/'native-cases.zip').exists() and not (owner/'compiler-artifacts.zip').exists()
        assert all((owner/leaf).is_file() for leaf in binding)
    sync=os.fsync
    calls=[]
    def inject(fd):
        calls.append(fd)
        if len(calls)==2 and case.startswith('late-'):
            changed={'late-native':src/'late-wake'/'receipt.json','late-compiler':folder/'native-menu-continuation.obj',
                     'late-result':result}[case]
            changed.write_bytes(b'changed')
        if case=='shortened' and len(calls)==2:
            with (src/'native-cases.zip').open('r+b') as f:f.truncate(17)
            raise OSError('fixture')
        if case=='foreign' and len(calls)==2:
            with (src/'native-cases.zip').open('ab') as f:f.write(b'foreign')
            raise OSError('fixture')
        if (case=='first' and len(calls)==1) or (case=='second' and len(calls)==2):raise OSError('fixture')
        sync(fd)
    with patch.object(os,'fsync',inject):
        try:
            if case in ('ok','simulation'):
                with patch.dict(g,MAX_PACKED=combined):receipt=g['pack']('case')
                assert receipt['bytes']+receipt['compiler']['bytes']==combined
            else:receipt=g['pack']('case')
        except OSError as e:assert str(e)=='fixture' and case!='ok'
        except ValueError as e:
            assert case.startswith('late-') and str(e) in ('native output changed','compiler output changed')
        else:assert case in ('ok','simulation')
    a,b=src/'native-cases.zip',owner/'compiler-artifacts.zip'
    print(case,a.stat().st_size,b.stat().st_size if b.exists() else None)
    if case in ('ok','simulation'):
        verify_pair=runpy.run_path('tools/decky_recovery_suite.py')['verify_wake_pair']
        verify=lambda receipt,src,owner:verify_pair(receipt,src,owner,pins,binding,disk)
        for name in pins:
            try:verify_pair(receipt,src,owner,{**pins,name:'0'*64},binding,disk)
            except ValueError as e:assert 'archived wake evidence changed' in str(e)
            else:raise AssertionError('changed receipt admitted')
        assert verify(receipt,src,owner)==receipt
        if disk is None:
            assert receipt['compiler']['files']==20 and not (owner/'disk-contract').exists()
            continue
        assert receipt['compiler']['files']==22 and not list((owner/'disk-contract').iterdir())
        for wrong in (None,{},dict.fromkeys(disk,'0'*64)):
            try:verify_pair(receipt,src,owner,pins,binding,wrong)
            except ValueError:pass
            else:raise AssertionError('unbound disk files accepted')
        for key,value in [('files',True),('bytes',0),('entriesRecovered',-1),('originalBytes',0),
                          ('sha256','0'*64),('archive',str(b)),('compiler',None),
                          ('compiler',dict(receipt['compiler'],sha256='0'*64))]:
            try:verify(dict(receipt,**{key:value}),src,owner)
            except ValueError:pass
            else:raise AssertionError('invalid pair accepted: '+key)
        for target,old,new,reason in [(a,'negative/','renamed1/','wake native layout'),
                                        (b,'steam-parent/Fixture.obj','steam-parent/renamed.obj','wake compiler layout')]:
            original_bytes=target.read_bytes()
            assert original_bytes.count(old.encode())>=2
            changed=original_bytes.replace(old.encode(),new.encode())
            assert len(changed)==len(original_bytes)
            target.write_bytes(changed)
            altered=json.loads(json.dumps(receipt))
            part=altered if target==a else altered['compiler']
            part['sha256']=hashlib.sha256(changed).hexdigest()
            try:verify(altered,src,owner)
            except ValueError as e:assert reason in str(e)
            else:raise AssertionError('renamed ZIP members admitted')
            target.write_bytes(original_bytes)
        leftover=owner/'steam-terminal'/'Fixture.obj'
        leftover.write_bytes(b'keep')
        try:verify(receipt,src,owner)
        except ValueError as e:assert 'loose compiler artifact' in str(e)
        else:raise AssertionError('loose compiler file ignored')
        assert leftover.read_bytes()==b'keep'
        leftover.unlink()
        stray=src/'unclaimed.log'
        stray.write_bytes(b'keep')
        try:verify(receipt,src,owner)
        except ValueError as e:assert 'unexpected loose' in str(e)
        else:raise AssertionError('unclaimed output ignored')
        assert stray.read_bytes()==b'keep'
        stray.unlink()
        assert not list(folder.iterdir()) and list(src.iterdir())==[a]
        for f in (a,b):
            with zipfile.ZipFile(f) as z:assert z.testzip() is None
    elif case.startswith('late-'):
        assert a.stat().st_size==b.stat().st_size==0
        assert (src/'late-wake'/'receipt.json').read_bytes()==(b'changed' if case=='late-native' else b'test')
        assert (folder/'native-menu-continuation.obj').read_bytes()==(b'changed' if case=='late-compiler' else b'compiler')
        assert (folder/'native-menu-continuation.exe').read_bytes()==b'compiler'
        assert result.read_bytes()==(b'changed' if case=='late-result' else raw)
    else:
        assert len(list(folder.iterdir()))==2 and (src/'late-wake'/'receipt.json').read_bytes()==b'test'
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
            ['second','first','foreign','shortened','late-native','late-compiler','late-result','simulation','ok']);
    },{retainScratch:()=>uncertain});
    assert(!fs.existsSync(scratch));
});

test('Decky controls receipt requires complete unique coverage and confirmed cleanup',()=>{
 const python=path.resolve('../../../Environment/Toolchains/python-embed/3.13.17/python.exe');
 const input=String.raw`
from pathlib import Path
import json,re,runpy
check=runpy.run_path('tools/decky_recovery_suite.py')['check']
source=Path('tools/decky_menu_controls_browser_selftest.cjs').read_text(encoding='utf-8')
names=re.findall(r"\bcheck\('([^']+)'\s*,",source)
for prefix in re.findall(r"\bcheck\('([^']+)'\s*\+overlay,",source):
    names.extend(prefix+x for x in ('true','false'))
rows=[[name,True] for name in names]
data=dict(report=rows,errors=[],cleanup=dict(mode='controls-browser',closed=True))
import io
class Log:
    def open(self,mode):
        assert mode=="rb"
        return io.BytesIO(self.read_text().encode())
    def __init__(self,d):self.d=d
    def read_text(self,*args,**kw):return json.dumps(self.d)
def verify(d):return check('controls-browser',Log(d),None,None)
assert verify(data)['checks']==98
for bad in [dict(data,errors=['boom']),dict(data,report=rows[:-1]),
            dict(data,report=rows[1:]+[rows[1]]),dict(data,report=rows[:-1]+[['replacement',True]]),
            dict(data,report=rows[:-1]+[[rows[-1][0],1]]),dict(data,report=rows[:-1]+[[rows[-1][0],False]]),
            dict(data,cleanup=None),dict(data,cleanup=dict(mode='offline',closed=True)),
            dict(data,cleanup=dict(mode='controls-browser',closed=1))]:
    try:verify(bad)
    except ValueError as error:assert 'controls browser' in str(error)
    else:raise AssertionError('accepted malformed receipt')
`;
 const child=spawnSync(python,['-I','-B','-X','utf8','-'],{input,encoding:'utf8',windowsHide:true,timeout:10000});
 assert.ifError(child.error);
 assert.equal(child.status,0,child.stderr);
});

test('Decky recovery rejects incomplete, repeated and reordered browser milestones',()=>{
 const python=path.resolve('../../../Environment/Toolchains/python-embed/3.13.17/python.exe');
 const input=String.raw`
import json,runpy
from pathlib import Path
suite=runpy.run_path('tools/decky_recovery_suite.py')
check=suite['check']
start=dict(event='inputs',router=suite['read'](suite['FIX']/'inputs.json')['wsrouter.ts'],
           client=suite['digest'](Path('decky-plugin/src/mirrorClient.ts')))
import io
class Log:
    def open(self,mode):
        assert mode=="rb"
        return io.BytesIO(self.read_text().encode())
    def __init__(self,rows):self.rows=rows
    def read_text(self,*args,**kwargs):return '\n'.join(map(json.dumps,self.rows))
def test(mode,body,**kwargs):
    terminal=dict(event='PASS',errors=[],writeCount=int(mode=='cpu'),mid=6,rid=4,**kwargs)
    rows=[start,*body,terminal,dict(event='cleanup',mode=mode,closed=True)]
    assert check(mode,Log(rows),None,None)==terminal
    for bad in [rows[:1]+rows[2:],rows[:1]+rows[1:2]+rows[1:],rows[:1]+rows[2:0:-1]+rows[3:],
                [dict(start,client='wrong')]+rows[1:],rows[:-2]+[dict(terminal,writeCount=False),rows[-1]],
                rows[:-1],rows+rows[-1:],rows[:-1]+[dict(rows[-1],closed=1)]]:
        try:check(mode,Log(bad),None,None)
        except ValueError:pass
        else:raise AssertionError('invalid '+mode+' receipt accepted')
test('offline',[dict(event='browser-offline-existing'),dict(event='browser-offline-reconnect')],network=['offline','online'])
test('cpu',[dict(event='busy-recovered',mode=m,cost=dict(elapsed=n),taskSeconds=1,connections=int(m=='lost-both'))
            for m,n in [('small',1300),('echo-first',15300),('input-first',15300),('lost-both',6000)]],
            result=dict(refused=True,busy=False))
events='external-only-pass official-down-mirror-ok router-full-sync-pass mirror-only-pass paused resumed queued-timeout-pass paused resumed original-10s-observation eventual-local'.split()
body=[dict(event=e) for e in events]+[dict(event='both-disrupted-local-first-pass',mid=5,rid=3),
    dict(event='both-disrupted-wan-first-pass',mid=6,rid=4)]+[dict(event=e) for e in ['paused','resumed']*3]
test('dual',body,attempts=4,freezes=[[kind,i*15500] for i,kind in enumerate(['freeze','resume']*5)])
`;
 const result=spawnSync(python,['-I','-B','-X','utf8','-'],{input,encoding:'utf8',windowsHide:true,timeout:10000});
 assert.ifError(result.error);
 assert.equal(result.status,0,result.stderr);
});

test('Decky output admission stays local and memory-only owners do not create directories',()=>{
 const code=String.raw`
 import fs from 'node:fs';
 import path from 'node:path';
 import assert from 'node:assert/strict';
 const expected=path.resolve('../../../Testing/YMCC/Evidence/DeckyRecovery/standalone/sidebar');
 const stat=fs.lstatSync;
 fs.lstatSync=(file,...args)=>file===expected?undefined:stat(file,...args);
 const made=[];
 fs.mkdirSync=dir=>made.push(dir);
 delete process.env.YMCC_DECKY_ARTIFACT_ROOT;
 delete process.env.YEMAN_WORKSPACE_ROOT;
 await import('./tools/fixtures/decky_lossless_memory_owner.mjs');
 assert.deepEqual(made,[]);
 let id=0;
 const load=()=>import('./tools/fixtures/decky_task_paths.mjs?run='+id++);
 assert.equal((await load()).task,expected);
 assert.deepEqual(made.splice(0),['validation','Build'].map(n=>path.join(expected,n)));
 process.env.YEMAN_WORKSPACE_ROOT=path.resolve('../../..');
 assert.equal((await load()).task,path.resolve('../../../Build/Tasks/YMCC-Decky-Sidebar'));
 made.length=0;
 for(const value of ['','relative','D:/fixture','G:/YeManCC-Work','G:/other','G:/YeManCC-Work/a/../b',
                     expected+'/NUL.js',expected+'/bad:stream',expected+'/tail.']){
  process.env.YMCC_DECKY_ARTIFACT_ROOT=value;
  await assert.rejects(load(),/Decky output/);
 }
 process.env.YMCC_DECKY_ARTIFACT_ROOT=expected;
 const originalRealpath=fs.realpathSync.native;
 fs.realpathSync.native=file=>file===expected?expected:originalRealpath(file);
 let size=0,count=0,links=1,symlink=false,closed=0,reads=0;
 fs.lstatSync=(file,...args)=>file===expected?{isDirectory:()=>true,isSymbolicLink:()=>false}:
   path.dirname(file)===expected?{isDirectory:()=>false,isSymbolicLink:()=>symlink,isFile:()=>true,nlink:links,size}:
   stat(file,...args);
 fs.opendirSync=folder=>{
  assert.equal(folder,expected);
  reads=0;
  return {readSync:()=>reads<count?{name:'file-'+(++reads)}:null,closeSync:()=>closed++};
 };
 count=1;size=64*1024**2;
 await assert.rejects(load(),/size limit/);
 process.env.YMCC_DECKY_ARTIFACT_ROOT=path.join(expected,'nested');
 await assert.rejects(load(),/size limit/);
 process.env.YMCC_DECKY_ARTIFACT_ROOT=expected;
 size=0;count=1000000;
 await assert.rejects(load(),/entry limit/);
 assert.equal(reads,2048);
 count=1;links=2;
 await assert.rejects(load(),/Invalid Decky standalone file/);
 links=1;symlink=true;
 await assert.rejects(load(),/Linked Decky standalone entry/);
 assert.equal(closed,5);
 assert.deepEqual(made,[]);
 symlink=false;size=64*1024**2-1;
 const slot=await load();
 assert.equal(slot.task,expected);
 assert.equal(closed,6);
 const target=path.join(slot.validation,'probe.json');
 assert.throws(()=>slot.writeValidation(target,'{}'),/size limit/);
 size=0;count=2047;
 assert.throws(()=>slot.writeValidation(target,'{}'),/entry limit/);
 assert.equal(made.length,2);
 made.length=0;
 fs.lstatSync=stat;
 fs.realpathSync.native=originalRealpath;
 fs.statfsSync=()=>({bavail:20n*1024n**3n,bsize:1n});
 await assert.rejects(load(),/Insufficient Decky/);
 fs.lstatSync=(file,...args)=>file===path.resolve('../../../Testing')?{isDirectory:()=>true,isSymbolicLink:()=>true}:stat(file,...args);
 await assert.rejects(load(),/ordinary directories/);
 assert.deepEqual(made,[]);
 `;
 const r=spawnSync(process.execPath,['--input-type=module','-e',code],{encoding:'utf8',windowsHide:true,timeout:10000});
 assert.equal(r.status,0,r.stderr);
});

test('Decky validation enforces UTF-8 byte limit before replacing an owned receipt',async()=>{
 await withHwinfoFixtureOutput(null,'native-scratch',(dir,env)=>{
  const code=String.raw`
  import fs from 'node:fs';
  import assert from 'node:assert/strict';
  import path from 'node:path';
  import {validation,writeValidation,readDeckyInput} from './tools/fixtures/decky_task_paths.mjs';
  const file=path.join(validation,'probe.json'),partial=file+'.partial';
  const write=fs.writeFileSync;
  try{
   fs.writeFileSync=fd=>fs.writeSync(fd,'x');
   assert.throws(()=>writeValidation(file,'{}',{flag:'wx'}),/Short Decky validation write/);
   assert(!fs.existsSync(file));
   fs.writeFileSync=fd=>{fs.writeSync(fd,'x');throw Error('simulated full disk')};
   assert.throws(()=>writeValidation(file,'{}',{flag:'wx'}),/simulated full disk/);
   assert(!fs.existsSync(file));
   fs.writeFileSync=fd=>{
    fs.writeSync(fd,'x');
    fs.renameSync(file,file+'.interrupted');
    write(file,'other',{flag:'wx'});
    throw Error('exclusive file replaced');
   };
   assert.throws(()=>writeValidation(file,'{}',{flag:'wx'}),/exclusive file replaced/);
   assert.equal(fs.readFileSync(file,'utf8'),'other');
  }finally{fs.writeFileSync=write;}
  const text='界'.repeat(21845)+'!';
  writeValidation(file,text);
  assert.equal(readDeckyInput(file,65536).toString('utf8'),text);
  assert.throws(()=>readDeckyInput(file,65535),/input size/);
  assert.throws(()=>readDeckyInput('D:/foreign.js',65536),/input path/);
  assert.throws(()=>readDeckyInput(file,32*1024**2+1),/input limit/);
  const read=fs.readSync;
  try{
   fs.readSync=()=>0;
   assert.throws(()=>readDeckyInput(file,65536),/Short Decky/);
   fs.readSync=(...args)=>{const n=read(...args);fs.appendFileSync(file,'!');return n;};
   assert.throws(()=>readDeckyInput(file,65536),/changed while reading/);
  }finally{fs.readSync=read;}
  writeValidation(file,text);
  assert.equal(fs.statSync(file).size,65536);
  assert.throws(()=>writeValidation(file,text+'x'),/64 KiB/);
  assert.throws(()=>writeValidation(file,'bad',{flag:'wx'}),{code:'EEXIST'});
  assert.throws(()=>writeValidation(path.join(validation,'..','other.json'),'bad'),/Invalid/);
  assert.equal(fs.readFileSync(file,'utf8'),text);
  fs.writeFileSync(partial,'foreign',{flag:'wx'});
  assert.throws(()=>writeValidation(file,'bad'),{code:'EEXIST'});
  assert.equal(fs.readFileSync(partial,'utf8'),'foreign');
  fs.unlinkSync(partial);
  const rename=fs.renameSync;
  fs.renameSync=()=>{throw Error('publish failed')};
  assert.throws(()=>writeValidation(file,'bad'),/publish failed/);
  fs.renameSync=rename;
  assert.equal(fs.readFileSync(file,'utf8'),text);
  assert(!fs.existsSync(partial));
  fs.renameSync=src=>{
   rename(src,src+'.moved');
   fs.writeFileSync(src,'foreign',{flag:'wx'});
   throw Error('replaced');
  };
  assert.throws(()=>writeValidation(file,'bad'),/replaced/);
  fs.renameSync=rename;
  assert.equal(fs.readFileSync(partial,'utf8'),'foreign');
  fs.unlinkSync(partial);
  writeValidation(file,'{}');
  assert.equal(fs.readFileSync(file,'utf8'),'{}');
  `;
  const r=spawnSync(process.execPath,['--input-type=module','-e',code],{
   env:{...env,YMCC_DECKY_ARTIFACT_ROOT:path.join(dir,'sidebar')},encoding:'utf8',windowsHide:true,timeout:10000});
  assert.equal(r.status,0,r.stderr);
 });
});

test('Decky storage admission reserves space and stops new runs without rotating evidence',()=>{
 const python=path.resolve('../../../Environment/Toolchains/python-embed/3.13.17/python.exe');
 const input=String.raw`
import runpy
from unittest.mock import patch, Mock
from types import SimpleNamespace
gate=runpy.run_path('tools/decky_recovery_suite.py')['storage_gate']
g=gate.__globals__
# No actual producer or run directory may be created for missing inputs.
assets=g['TESTING']/'Workspace/DeckyRecoveryInputs/v4.0.0'
missing=g['TESTING']/'Workspace/nonexistent-decky-input-test'
args=SimpleNamespace(steam_sp=missing)
for group in ('browser','wallpaper','controls','wake'):
    with patch.dict(g,storage_gate=lambda *a,**k:{}),patch.object(g['Path'],'mkdir',side_effect=AssertionError('created output')):
        try:g['execute_plan'](args,[group],[],{},missing,None,missing,False,False)
        except ValueError as e:assert 'fixture input' in str(e) or 'steam-sp' in str(e)
        else:raise AssertionError('missing dependency admitted')
# Exercise only path and size admission; no Steam code is evaluated.
for foreign in (g['WORK'].parent/'outside.js',g['WORK']/'..'/'outside.js',g['Path']('D:/outside.js')):
    with patch.object(g['Path'],'resolve',side_effect=AssertionError('foreign path probed')):
        try:g['menu_input_path'](foreign)
        except ValueError as e:assert 'outside workspace' in str(e)
        else:raise AssertionError('external Steam menu admitted')
    with patch.object(g['Path'],'resolve',side_effect=AssertionError('foreign directory probed')):
        try:g['steam_modules'](foreign)
        except ValueError as e:assert '--steam-dir' in str(e)
        else:raise AssertionError('external DLL source admitted')
with patch.object(g['Path'],'mkdir',side_effect=AssertionError('created output')):
    try:g['steam_modules'](missing)
    except ValueError as e:assert 'DLL pair' in str(e)
    else:raise AssertionError('missing DLL pair admitted')
with patch.object(g['Path'],'is_file',return_value=True):
    for size in (0,256*1024**2+1):
        with patch.dict(g,daily_stamp=lambda _:(1,2,size,3)):
            try:g['steam_modules'](missing)
            except ValueError as e:assert 'DLL pair' in str(e)
            else:raise AssertionError('invalid DLL size admitted')
    with patch.dict(g,daily_stamp=lambda _:(1,2,256*1024**2,3)):
        assert [p.name for p in g['steam_modules'](missing)]==['steamclient64.dll','SteamUI.dll']
local=(g['FIX']/'inputs.json').resolve()
for group in ('controls','wake'):
    expected={local:g['digest'](local)}
    with patch.dict(g,QAM_UI=local,QAM_UI_SHA='mismatch'):
        if group=='controls':
            try:g['preflight_inputs']([group],assets,local)
            except ValueError as e:assert 'Decky UI archive' in str(e)
            else:raise AssertionError('unverified archive admitted')
        else:assert g['preflight_inputs']([group],assets,local)==expected
    for size in (0,32*1024**2+1):
        with patch.dict(g,daily_stamp=lambda _:(1,2,size,3),digest=lambda _:1/0):
            try:g['preflight_inputs']([group],assets,local)
            except ValueError as e:assert 'oversized' in str(e)
            else:raise AssertionError('invalid menu size')
    with patch.dict(g,daily_stamp=Mock(side_effect=[(1,2,3,4),(1,2,3,5)])):
        try:g['preflight_inputs']([group],assets,local)
        except ValueError as e:assert 'changed during admission' in str(e)
        else:raise AssertionError('unstable source admitted')
for tool,expected in [('NODE','workspace Node'),('PWSH','workspace PowerShell'),(None,'step source')]:
    with patch.dict(g,**({tool:missing} if tool else {})):
        command=[str(g['PWSH']),'-NoProfile','-File',str(missing)] if tool=='PWSH' else [str(g['NODE']),str(missing)]
        with patch.dict(g,storage_gate=lambda *a,**k:{}),patch.object(g['Path'],'mkdir',side_effect=AssertionError('created output')):
            try:g['execute_plan'](args,['quick'],[dict(argv=command)],{},missing,None,missing,False,False)
            except ValueError as e:assert expected in str(e)
            else:raise AssertionError('missing tool or source admitted')
import json
names=['playwright','playwright-core','playwright-core','esbuild']
def probe(rows):
    with patch.dict(g,capture_receipt=lambda *a,**kw:json.dumps(rows)):
        try:g['browser_inputs'](['browser'],assets,{},assets.parent,10)
        except ValueError as e:return str(e)
        raise AssertionError('unexpected module resolution accepted')
bad=[[name,str(missing/name/'package.json'),str(missing/name/'index.js')] for name in names]
assert 'incomplete' in probe(bad[1:])
assert 'unexpected Decky module source' in probe(bad)
bad[0][1]=str(assets/'node_modules/playwright/package.json')
assert 'entry outside package' in probe(bad)
with patch.dict(g,read=lambda _:{}):
    try:g['preflight_inputs'](['browser'],assets,missing)
    except ValueError as e:assert 'input list changed' in str(e)
    else:raise AssertionError('empty manifest admitted')
base=g['FIX'].resolve()
def reject():
    try: gate(base,True)
    except ValueError: return
    raise AssertionError('capacity accepted')
with patch.object(g['shutil'],'disk_usage',return_value=SimpleNamespace(free=30*1024**3)):
    before=gate(base,True)
    for key,limit in [('MAX_RUNS',before['runs']),('MAX_EVIDENCE_ENTRIES',before['entries']),
                      ('MAX_EVIDENCE_BYTES',before['bytes']+g['RUN_RESERVE']-1)]:
        with patch.dict(g,{key:limit}):
            assert gate(base)==before
            reject()
    assert gate(base,True)==before
    for stage,mib,slots in [('step',3,2),('archive',17,2),('report',1,1)]:
        required=mib*1024**2
        with patch.dict(g,MAX_EVIDENCE_BYTES=before['bytes']+required,MAX_EVIDENCE_ENTRIES=before['entries']+slots):
            assert gate(base,stage=stage)==before
            for key in ('MAX_EVIDENCE_BYTES','MAX_EVIDENCE_ENTRIES'):
                with patch.dict(g,{key:g[key]-1}):
                    try:gate(base,stage=stage)
                    except ValueError as e:assert 'capacity reached' in str(e)
                    else:raise AssertionError('unreserved '+stage+' '+key)
        with patch.object(g['shutil'],'disk_usage',return_value=SimpleNamespace(free=20*1024**3+required)):
            try:gate(base,stage=stage)
            except ValueError as e:assert 'insufficient G:' in str(e)
            else:raise AssertionError('free space floor not enforced')
with patch.object(g['shutil'],'disk_usage',return_value=SimpleNamespace(free=20*1024**3+g['RUN_RESERVE'])):
    reject()
`;
 const r=spawnSync(python,['-I','-B','-X','utf8','-'],{input,encoding:'utf8',windowsHide:true});
 assert.ifError(r.error);
 assert.equal(r.status,0,r.stderr);
});

test('daily browser rotation rejects alien files, late runs and foreign archives',async()=>{
 const input=String.raw`
import runpy,os,json,zipfile
from pathlib import Path
publish=runpy.run_path('tools/decky_recovery_suite.py')['publish_daily']
g=publish.__globals__
g['TESTING']=Path(os.environ['TEMP']).resolve()
g['check']=lambda name,*args: dict(mode=name)
base=g['TESTING']/'Evidence/DeckyRecovery'
def create(seq,started):
    out=base/f'D4-20261226-120000-{seq:08x}'
    out.mkdir(parents=True)
    rows=[]
    for mode in ('dual','offline','cpu'):
        log=out/(mode+'.log')
        log.write_text(mode)
        rows.append(dict(name=mode,status='PASS',exit=0,logHash=g['digest'](log),receipt=dict(mode=mode)))
    report=dict(status='PASS',profile='browser',daily=True,evidence=str(out),steps=rows,started=started,
                id=g['ID'],passed=len(rows),realSleep=False,installedSteam=False,realSteamRecoveryVerified=False,
                nativeDiskCompatibility='NOT_TESTED')
    g['save'](out/'result.json',report)
    return out,report,out.stat()
def reject(args):
    before={p:p.read_bytes() for p in base.rglob('*') if p.is_file()}
    try: publish(*args)
    except (ValueError,zipfile.BadZipFile): pass
    else: raise AssertionError('unexpected publication')
    assert before=={p:p.read_bytes() for p in base.rglob('*') if p.is_file()}
import subprocess,sys
lock=base/'.suite-writer.lock'
child="""import os,runpy
from pathlib import Path
writer=runpy.run_path('tools/decky_recovery_suite.py')['suite_writer']
base=Path(os.environ['TEMP']).resolve()
writer.__wrapped__.__globals__['TESTING']=base
try:
    with writer(base/'Evidence/DeckyRecovery'):
        os._exit(23)
except RuntimeError as exc:
    assert 'writer busy' in str(exc)
    os._exit(24)
"""
def compete():
    return subprocess.run([sys.executable,'-I','-B','-c',child],timeout=10).returncode
with g['suite_writer'](base):
    assert compete()==24
    assert list(base.iterdir())==[lock]
assert not lock.exists()
assert compete()==23 and not lock.exists()
lock.write_bytes(b'foreign')
assert compete()==24 and lock.read_bytes()==b'foreign'
lock.unlink()
other=base/'wallpaper-latest.zip'
one=create(1,1)
other.write_bytes(b'other')
archive=publish(*one)
assert not one[0].exists()
two=create(2,3)
alien=two[0]/'extra'
alien.write_text('keep')
reject(two)
alien.unlink()
assert publish(*two)==archive
with zipfile.ZipFile(archive) as z:
    assert z.testzip() is None and len(z.namelist())==4 and json.loads(z.read('result.json'))['started']==3
reject(create(3,2))
import io
from unittest.mock import patch
# Include the end-of-central-directory record in the disk cap.
def packed(limit):
    target=io.BytesIO()
    with patch.dict(g,DAILY_LIMIT=limit):
        with zipfile.ZipFile(g['DailyZipSink'](target),'w') as z:
            z.writestr('a',b'123')
    return len(target.getvalue())
size=packed(1024)
assert packed(size)==size
try:packed(size-1)
except ValueError as e:assert 'daily ZIP exceeds' in str(e)
else:raise AssertionError('ZIP footer crossed limit')
import hashlib
name='wp-selection-replaced'
source='decky-plugin/src/fixture.ts'
member='wallpaper-tested-source/'+hashlib.sha256(source.encode()).hexdigest()
for fault in ('none','hash','path','variant','missing'):
    payload=io.BytesIO()
    receipt=dict(path=source,snapshot=str(base/member),sha256=hashlib.sha256(b'abc').hexdigest())
    if fault=='path':receipt['snapshot']=str(base/'other')
    data=dict(ok=True,sharedInputs=True,results=[dict(variant='wrong' if fault=='variant' else name[3:])],testedSources=[receipt])
    with zipfile.ZipFile(payload,'w') as z:
        z.writestr('result.json','{}')
        z.writestr(name+'.log','pass')
        z.writestr(name+'/wallpaper-startup-results.json',json.dumps(data))
        if fault!='missing':z.writestr(member,b'xyz' if fault=='hash' else b'abc')
    with zipfile.ZipFile(payload) as z:
        try:g['verify_daily_members'](z,'wallpaper',dict(evidence=str(base)),[name])
        except (ValueError,KeyError):assert fault!='none'
        else:assert fault=='none'
third=create(5,5)
original=archive.read_bytes()
from types import SimpleNamespace
def refused_before_run(expected):
    out=base/'D4-20261226-120000-ffffffff'
    try:g['execute_plan'](SimpleNamespace(profile='browser'),['browser'],[],dict(daily=True),out,None,None,False,False)
    except ValueError as exc:assert expected in str(exc),str(exc)
    else:raise AssertionError('bad daily destination admitted')
    assert not out.exists()
busy=base/'browser-latest.partial'
busy.write_bytes(b'other')
refused_before_run('occupied daily staging')
assert busy.read_bytes()==b'other' and archive.read_bytes()==original
busy.unlink()
for fault in ('hash','duplicate','extra'):
    with zipfile.ZipFile(io.BytesIO(original)) as old,zipfile.ZipFile(archive,'w') as altered:
        altered.comment=old.comment
        for name in old.namelist():
            altered.writestr(name,b'bad' if fault=='hash' and name=='cpu.log' else old.read(name))
        if fault=='duplicate':altered.writestr('CPU.LOG',b'other')
        if fault=='extra':altered.writestr('personal-note.txt',b'other')
    before=archive.read_bytes()
    refused_before_run({'hash':'log mismatch','duplicate':'not a daily archive','extra':'unexpected or missing'}[fault])
    assert archive.read_bytes()==before
# A valid ZIP with the right marker and log hashes can still belong to a
# different owner. Retain it, even if every filename matches our inventory.
for delta in [dict(id='foreign'),dict(evidence=str(base/'not-a-run')),dict(passed=2),
              dict(successOutput=str(other)),dict(installedSteam=0),dict(realSleep=True),
              dict(realSteamRecoveryVerified=True),dict(nativeDiskCompatibility='MATCHED'),
              dict(started=True),dict(started=float('-inf')),dict(duplicate=True),dict(boolExit=True)]:
    with zipfile.ZipFile(io.BytesIO(original)) as old,zipfile.ZipFile(archive,'w') as altered:
        altered.comment=old.comment
        for name in old.namelist():
            data=old.read(name)
            if name=='result.json':
                previous=json.loads(data)
                if 'duplicate' in delta:data=b'{"id":"foreign",'+data[1:]
                elif 'boolExit' in delta:
                    previous['steps'][0]['exit']=False
                    data=json.dumps(previous).encode()
                else:data=json.dumps({**previous,**delta}).encode()
            altered.writestr(name,data)
    before=archive.read_bytes()
    try:g['daily_destination'](base,'browser',20)
    except ValueError:pass
    else:raise AssertionError('unqualified prior archive accepted: '+str(delta))
    assert archive.read_bytes()==before and not busy.exists()
archive.write_bytes(original)
read_input=g['daily_bytes']
def change_prior(file,identity):
    archive.write_bytes(b'changed while packing')
    return read_input(file,identity)
with patch.dict(g,daily_bytes=change_prior):
    try:publish(*third)
    except ValueError as e:assert 'daily archive changed' in str(e)
    else:raise AssertionError('overwrote replaced archive')
assert archive.read_bytes()==b'changed while packing' and (third[0]/'result.json').is_file()
assert not list(base.glob('*.partial'))
archive.write_bytes(original)
def same_stamp_edit(file):
    before=file.stat()
    with file.open('r+b') as stream:
        first=stream.read(1)
        stream.seek(0)
        stream.write(bytes([first[0]^1]))
    os.utime(file,ns=(before.st_atime_ns,before.st_mtime_ns))
    assert g['daily_stamp'](file)==(before.st_dev,before.st_ino,before.st_size,before.st_mtime_ns)
# The bytes put into the ZIP must be those admitted before writing, not
# just the same bytes observed at the subsequent verification pass.
for seq,leaf in [(21,'dual.log'),(22,'result.json')]:
    run=create(seq,seq)
    changed=run[0]/leaf
    def edit_before_copy(file,identity):
        if file==changed and not edit_before_copy.done:
            same_stamp_edit(file)
            edit_before_copy.done=True
        return read_input(file,identity)
    edit_before_copy.done=False
    with patch.dict(g,daily_bytes=edit_before_copy):
        try:publish(*run)
        except ValueError as exc:assert 'changed' in str(exc),str(exc)
        else:raise AssertionError('published modified input: '+leaf)
    assert edit_before_copy.done and changed.is_file()
    assert archive.read_bytes()==original and not busy.exists()
def edit_prior(file,identity):
    if archive.read_bytes()==original:same_stamp_edit(archive)
    return read_input(file,identity)
with patch.dict(g,daily_bytes=edit_prior):
    try:publish(*third)
    except ValueError as e:assert 'daily archive changed' in str(e)
    else:raise AssertionError('overwrote same-size modified archive')
assert archive.read_bytes()!=original and (third[0]/'result.json').exists() and not busy.exists()
archive.write_bytes(original)
replace=Path.replace
for case in ('archive','source'):
    current=create(10 if case=='archive' else 11,10)
    def edit_on_publish(self,target):
        result=replace(self,target)
        if target==archive:same_stamp_edit(archive if case=='archive' else current[0]/'dual.log')
        return result
    with patch.object(Path,'replace',edit_on_publish):
        try:publish(*current)
        except ValueError as e:assert 'changed' in str(e),str(e)
        else:raise AssertionError('retired inputs after same-size edit: '+case)
    assert (current[0]/'result.json').is_file() and len(list(current[0].glob('*.log')))==3
    archive.write_bytes(original)
def grow(file,identity):
    with file.open('ab') as stream:stream.write(b'x')
    return read_input(file,identity)
with patch.dict(g,daily_bytes=grow):
    try:publish(*third)
    except ValueError as e:assert 'daily input replaced' in str(e)
    else:raise AssertionError('growing input admitted')
assert archive.read_bytes()==original and not list(base.glob('*.partial'))
archive.write_bytes(b'foreign')
reject(create(4,4))
assert other.read_bytes()==b'other'
`;
 let uncertain=false;
 await withHwinfoFixtureOutput(null,'native-scratch',(_,env)=>{
  uncertain=true;
  const python=path.resolve('../../../Environment/Toolchains/python-embed/3.13.17/python.exe');
  const r=spawnSync(python,['-I','-B','-X','utf8','-'],{env,input,encoding:'utf8',windowsHide:true,timeout:30000});
  uncertain=!!r.error||!!r.signal||!Number.isInteger(r.status);
  assert.ifError(r.error);
  assert.equal(r.status,0,r.stderr);
 },{retainScratch:()=>uncertain});
});

test('Decky game actions and debounce validates actual isolated reports and rejects lost coverage',async()=>{
 const input=String.raw`
import os,runpy,json,subprocess,copy
from pathlib import Path
out=Path(os.environ['TEMP']).resolve()
env=dict(os.environ,YMCC_DECKY_ARTIFACT_ROOT=str(out/'sidebar'))
check=runpy.run_path('tools/decky_recovery_suite.py')['check']
for name,count,file,writes in [('game_actions',9,None,'physicalHardwareWrites'),
        ('power_debounce',22,'MAINLINE22-POWER-DEBOUNCE.json','hardwareWrites'),
        ('fan_choice_debounce',21,'FAN-CHOICE-DEBOUNCE.json','realHardwareWrites')]:
    log=out/(name+'.log')
    with log.open('xb') as stream:
        subprocess.run(['../../../Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe',
                        'tools/decky_sidebar_'+name+'_selftest.mjs'],stdout=stream,env=env,check=True)
    report=out/'sidebar/validation'/file if file else log
    raw=report.read_text(encoding='utf8')
    data=json.loads(raw)
    assert check(name,log,out,None)['checks']==count
    key='results' if file else 'cases'
    changes=[{key:data[key][::-1]},{key:data[key][:-1]},{writes:False},{writes:1}]
    if name=='fan_choice_debounce':
        changes.extend([dict(selectedCase='dispose'),dict(omitted=['dispose']),dict(productionScheduler=1)])
        for i in range(5):
            rows=copy.deepcopy(data['finalAdmissionBoundaries'])
            rows[i]['sendCallbacks']=int(i!=4)
            changes.append(dict(finalAdmissionBoundaries=rows))
    elif file:changes.append(dict(virtualClock=False))
    else:changes.append(dict(status='failed'))
    for bad in [raw.replace('{','{"'+writes+'":1,',1)]+[json.dumps({**data,**delta}) for delta in changes]:
        report.write_text(bad,encoding='utf8')
        try:check(name,log,out,None)
        except ValueError:pass
        else:raise AssertionError('invalid '+name+' evidence accepted')
`;
 let uncertain=false;
 await withHwinfoFixtureOutput(null,'native-scratch',(_,env)=>{
  uncertain=true;
  const python=path.resolve('../../../Environment/Toolchains/python-embed/3.13.17/python.exe');
  const r=spawnSync(python,['-I','-B','-X','utf8','-'],{env,input,encoding:'utf8',windowsHide:true});
  uncertain=!!r.error||!!r.signal||!Number.isInteger(r.status);
  assert.ifError(r.error);
  assert.equal(r.status,0,r.stderr);
 },{retainScratch:()=>uncertain});
});

test('Decky Lossless resilience validates actual isolated reports and rejects lost coverage',async()=>{
 const input=String.raw`
import os,runpy,json,subprocess,copy
from pathlib import Path
out=Path(os.environ['TEMP']).resolve()
env=dict(os.environ,YMCC_DECKY_ARTIFACT_ROOT=str(out/'sidebar'))
log=out/'lossless.log'
with log.open('xb') as stream:
    subprocess.run(['../../../Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe',
                    'tools/decky_sidebar_lossless_resilience_selftest.mjs'],stdout=stream,env=env,check=True)
check=runpy.run_path('tools/decky_recovery_suite.py')['check']
def verify():
    return check('lossless_resilience',log,out,None)
folder=out/'sidebar/validation'
report=folder/'lossless-resilience-selftest.json'
original=report.read_bytes()
data=json.loads(original)
assert verify()['checks']==52
def reject(file,bad):
    file.write_bytes(bad)
    try:verify()
    except ValueError:pass
    else:raise AssertionError('invalid Lossless evidence accepted: '+file.name)
for delta in [dict(selection='exact-cases'),dict(selectedNames=[]),dict(skipped=['x']),
              dict(notRunAfterFailure=['x']),dict(failure={}),dict(memoryOwnersOnly=1),
              dict(hardwareWrites=False),dict(results=data['results'][::-1],selectedNames=data['results'][::-1])]:
    reject(report,json.dumps({**data,**delta}).encode())
reject(report,original+b' '*65537)
reject(report,original.replace(b'{',b'{"hardwareWrites":1,',1))
report.write_bytes(original)
for name in ('action-traces','failure-receipts'):
    file=folder/('lossless-'+name+'.jsonl')
    wire=file.read_bytes()
    for bad in [wire[:-1],wire+b' ',wire.replace(b'owner',b'other',1)]:
        reject(file,bad)
    file.write_bytes(wire)
assert verify()['checks']==52
`;
 let uncertain=false;
 await withHwinfoFixtureOutput(null,'native-scratch',(_,env)=>{
  uncertain=true;
  const python=path.resolve('../../../Environment/Toolchains/python-embed/3.13.17/python.exe');
  const r=spawnSync(python,['-I','-B','-X','utf8','-'],{env,input,encoding:'utf8',windowsHide:true});
  uncertain=!!r.error||!!r.signal||!Number.isInteger(r.status);
  assert.ifError(r.error);
  assert.equal(r.status,0,r.stderr);
 },{retainScratch:()=>uncertain});
});

test('Decky speed and profile import/remove validate actual isolated reports and rejects lost coverage',async()=>{
 const input=String.raw`
import os,runpy,json,subprocess,copy
from pathlib import Path
out=Path(os.environ['TEMP']).resolve()
env=dict(os.environ,YMCC_DECKY_ARTIFACT_ROOT=str(out/'sidebar'))
log=out/'profile.log'
with log.open('xb') as stream:
    subprocess.run(['../../../Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe',
                    'tools/decky_sidebar_profile_selftest.mjs'],stdout=stream,env=env,check=True)
check=runpy.run_path('tools/decky_recovery_suite.py')['check']
speed_log=out/'speed.log'
with speed_log.open('xb') as stream:
    subprocess.run(['../../../Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe',
                    'tools/decky_sidebar_console22_actions_selftest.mjs','--speed-only'],stdout=stream,env=env,check=True)
speed_file=out/'sidebar/validation/MAINLINE22-ACTIONS.json'
speed=speed_file.read_bytes()
data=json.loads(speed)
assert check('console22-speed',speed_log,out,None)==dict(checks=9,skipped=10,scope='speed-only')
changes=[dict(scope='all'),dict(executedThisRun=1),dict(originalStore=False),dict(hardwareWrites=False),
         dict(realConfigWrites=1),dict(productionHostRelayAdapters=False),dict(cases=19),
         dict(results=data['results'][::-1]),dict(skippedNames=[]),dict(skippedNames=data['skippedNames'][::-1])]
for bad in [speed+b' '*65537,speed.replace(b'{',b'{"cases":1,',1)]+[json.dumps({**data,**d}).encode() for d in changes]:
    speed_file.write_bytes(bad)
    try:check('console22-speed',speed_log,out,None)
    except ValueError:pass
    else:raise AssertionError('invalid speed evidence accepted')
speed_file.write_bytes(speed)
speed_log.write_bytes(b' '*1048576+speed_log.read_bytes())
try:check('console22-speed',speed_log,out,None)
except ValueError:pass
else:raise AssertionError('oversized log accepted')

report=out/'sidebar/validation/PROFILE-IMPORT-REMOVE.json'
original=json.loads(report.read_bytes())
assert check('profile',log,out,None)['checks']==33
for delta in [dict(results=original['results'][::-1]),dict(results=original['results'][:-1]),
              dict(realHardwareWrites=False),dict(realHardwareWrites=1),dict(status='failed'),
              dict(productionRelay=False),dict(productionHost=False),dict(productionProfileAdapter=1),
              dict(productionQueuedStore=False)]:
    report.write_text(json.dumps({**original,**delta}))
    try:check('profile',log,out,None)
    except ValueError:pass
    else:raise AssertionError('invalid profile evidence accepted')
report.write_text(json.dumps(original))
raw=log.read_text()
for bad in [raw+raw,raw.splitlines()[-1],raw.replace('"restores":0','"restores":1'),
            raw.replace('"committed":true','"committed":1'),raw.replace('PASS 33','PASS 32')]:
    log.write_text(bad)
    try:check('profile',log,out,None)
    except ValueError:pass
    else:raise AssertionError('invalid profile log accepted')
`;
 let uncertain=false;
 await withHwinfoFixtureOutput(null,'native-scratch',(_,env)=>{
  uncertain=true;
  const python=path.resolve('../../../Environment/Toolchains/python-embed/3.13.17/python.exe');
  const r=spawnSync(python,['-I','-B','-X','utf8','-'],{env,input,encoding:'utf8',windowsHide:true});
  uncertain=!!r.error||!!r.signal||!Number.isInteger(r.status);
  assert.ifError(r.error);
  assert.equal(r.status,0,r.stderr);
 },{retainScratch:()=>uncertain});
});

test('Decky monitor switch validates actual isolated reports and rejects lost coverage',async()=>{
 const input=String.raw`
import os,runpy,json,subprocess,copy
from pathlib import Path
out=Path(os.environ['TEMP']).resolve()
env=dict(os.environ,YMCC_DECKY_ARTIFACT_ROOT=str(out/'sidebar'))
log=out/'monitor_switch.log'
with log.open('xb') as stream:
    subprocess.run(['../../../Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe',
                    'tools/decky_sidebar_monitor_switch_selftest.mjs'],stdout=stream,env=env,check=True)
check=runpy.run_path('tools/decky_recovery_suite.py')['check']
slider_log=out/'slider_drag.log'
with slider_log.open('xb') as stream:
    subprocess.run(['../../../Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe',
                    'tools/decky_sidebar_slider_drag_selftest.mjs'],stdout=stream,env=env,check=True)
slider_file=out/'sidebar/validation/SLIDER-DRAG-REGRESSION.json'
slider=json.loads(slider_file.read_bytes())
assert check('slider_drag',slider_log,out,None)['checks']==199
for delta in [dict(scope='menu-actions'),dict(executedThisRun=False),dict(skippedCases=9),
              dict(results=slider['results'][::-1]),dict(results=slider['results'][:-1]),
              dict(strictBrowserTimers=False),dict(realHardwareWrites=1)]:
    slider_file.write_text(json.dumps({**slider,**delta}))
    try:check('slider_drag',slider_log,out,None)
    except ValueError:pass
    else:raise AssertionError('invalid slider evidence accepted')
dropdown_log=out/'native_dropdown.log'
with dropdown_log.open('xb') as stream:
    subprocess.run(['../../../Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe',
                    'tools/decky_sidebar_native_dropdown_selftest.mjs'],stdout=stream,env=env,check=True)
dropdown_file=out/'sidebar/validation/MAINLINE22-ANCHORED-DROPDOWN.json'
dropdown=json.loads(dropdown_file.read_bytes())
assert check('native_dropdown',dropdown_log,out,None)['checks']==20
for delta in [dict(results=dropdown['results'][:-1]),dict(results=dropdown['results'][::-1]),
              dict(cases=20.0),dict(productionComponent=1),dict(actualSteamFocus=True),
              dict(hardwareWrites=1),dict(hardwareWrites=False)]:
    dropdown_file.write_text(json.dumps({**dropdown,**delta}))
    try:check('native_dropdown',dropdown_log,out,None)
    except ValueError:pass
    else:raise AssertionError('invalid dropdown evidence accepted')
panel_log=out/'controls34.log'
with panel_log.open('xb') as stream:
    subprocess.run(['../../../Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe',
                    'tools/decky_sidebar_controls34_selftest.mjs'],stdout=stream,env=env,check=True)
panel_file=out/'sidebar/validation/CONTROLS34-CLIENT-HOST.json'
panel=json.loads(panel_file.read_bytes())
assert check('controls34',panel_log,out,None)['checks']==46
for delta in [dict(results=panel['results'][:43]),dict(results=panel['results'][::-1]),
              dict(memoryIOOnly=False),dict(realConfigurationWrites=1),dict(realFanOrGyroWrites=False),
              dict(actualProductionClientHostRelay=False)]:
    panel_file.write_text(json.dumps({**panel,**delta}))
    try:check('controls34',panel_log,out,None)
    except ValueError:pass
    else:raise AssertionError('invalid controls34 report accepted')
performance_log=out/'mainline_controls.log'
with performance_log.open('xb') as stream:
    subprocess.run(['../../../Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe',
                    'tools/decky_sidebar_mainline_controls_selftest.mjs'],stdout=stream,env=env,check=True)
performance_file=out/'sidebar/validation/MAINLINE-CONTROLS-COMPATIBILITY.json'
performance=json.loads(performance_file.read_bytes())
assert check('mainline_controls',performance_log,out,None)['checks']==22
for delta in [dict(status='failed'),dict(results=performance['results'][:18]),
              dict(results=performance['results'][::-1]),dict(physicalHardwareWrites=1),
              dict(productionProjection=False),dict(productionIntentAdapter=False),dict(productionBankPatcher=False)]:
    performance_file.write_text(json.dumps({**performance,**delta}))
    try:check('mainline_controls',performance_log,out,None)
    except ValueError:pass
    else:raise AssertionError('invalid performance controls report accepted')
gyro_log=out/'gyro.log'
with gyro_log.open('xb') as stream:
    subprocess.run(['../../../Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe',
                    'tools/decky_sidebar_gyro_selftest.mjs'],stdout=stream,env=env,check=True)
gyro_file=out/'sidebar/validation/MAINLINE21-GYRO-ACTIONS.json'
gyro=json.loads(gyro_file.read_bytes())
assert check('gyro',gyro_log,out,None)['combinations']==480
for change in [dict(combinations=479),dict(globalInputOwner=False),dict(actualSteam=True),
               dict(physicalHardwareWrites=1),dict(realConfigWrites=False),dict(retiredGameInputControls=False),
               dict(results=gyro['results'][::-1]),dict(results=gyro['results'][:-1]),dict(stage='other')]:
    altered={**gyro,**change}
    gyro_file.write_text(json.dumps(altered))
    gyro_log.write_text('\n'.join(['PASS '+t for t in altered['results']]+[json.dumps(altered)]))
    try:check('gyro',gyro_log,out,None)
    except ValueError:pass
    else:raise AssertionError('invalid gyro evidence accepted')
global_log=out/'global_controls.log'
with global_log.open('xb') as stream:
    subprocess.run(['../../../Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe',
                    'tools/decky_sidebar_global_controls_selftest.mjs'],stdout=stream,env=env,check=True)
global_file=out/'sidebar/validation/GLOBAL-CONTROLS.json'
def verify_global():return check('global_controls',global_log,out,None)
assert verify_global()['checks']==36
original_global=json.loads(global_file.read_bytes())
for delta in [dict(selection='exact-case'),dict(results=original_global['results'][:-1]),
              dict(results=original_global['results'][::-1]),dict(physicalHardwareWrites=1),
              dict(memoryIoBoundaries=False),dict(realConfigWrites=False)]:
    global_file.write_text(json.dumps({**original_global,**delta}))
    try:verify_global()
    except ValueError:pass
    else:raise AssertionError('invalid global report accepted')
global_file.write_text(json.dumps(original_global))
metrics,footer=global_log.read_text().splitlines()
for mode in ('burst','fresh','blocked'):
    for field,value in [('samples',119),('hostStringifies',1),('clockReads',121),('extraSnapshots',1),
                        ('inputSaves',1),('timers',1),('inputSaves',False)]:
        data=json.loads(metrics)
        counts=data['controllerPresentationMeasurements']
        (counts if mode=='burst' else counts[mode])[field]=value
        global_log.write_text(json.dumps(data)+'\n'+footer)
        try:verify_global()
        except ValueError as e:assert 'telemetry mismatch' in str(e)
        else:raise AssertionError('invalid controller telemetry accepted: '+mode+' '+field)
frame_log=out/'frame_touchpad.log'
with frame_log.open('xb') as stream:
    subprocess.run(['../../../Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe',
                    'tools/decky_sidebar_frame_touchpad_selftest.mjs'],stdout=stream,env=env,check=True)
frame=out/'sidebar/validation/MAINLINE23-FRAME-TOUCHPAD.json'
def verify_frame():return check('frame_touchpad',frame_log,out,None)
assert verify_frame()['checks']==49
full=json.loads(frame.read_bytes())
for delta in [dict(notRun=['late']),dict(selection=['old']),dict(fullOriginalSuiteExecuted=False),
              dict(results=full['results'][:47]),dict(results=full['results'][:-1]+full['results'][:1]),
              dict(hardwareWrites=1),dict(realConfigWrites=False),dict(originalStore=False)]:
    frame.write_text(json.dumps({**full,**delta}))
    try:verify_frame()
    except ValueError:pass
    else:raise AssertionError('invalid frame/touchpad report accepted')
def verify():return check('monitor_switch',log,out,None)
assert verify()['checks']==21
file=out/'sidebar/validation/MONITOR-SWITCH-SELFTEST.json'
original=json.loads(file.read_bytes())
for fault in ('duplicate','missing','old-only','hardwareWrites','realConfigWrites','relay','disagree','boolean','footer'):
    data=copy.deepcopy(original)
    if fault=='duplicate':data['results'][-1]=data['results'][0]
    if fault=='missing':data['results'].pop()
    if fault=='old-only':data.update(cases=19,results=data['results'][:19])
    if fault in ('hardwareWrites','realConfigWrites'):data[fault]=1
    if fault=='relay':data['exactProductionHostRelayAction']=False
    file.write_text(json.dumps(data))
    if fault=='boolean':file.write_text(json.dumps(dict(data,hardwareWrites=False)))
    if fault=='disagree':data['cases']=20
    log.write_text(json.dumps(data)+'\nDecky monitor switch PASS '+('19' if fault=='footer' else '21'))
    try: verify()
    except ValueError:pass
    else:raise AssertionError(fault)
`;
 let uncertain=false;
 await withHwinfoFixtureOutput(null,'native-scratch',(_,env)=>{
  uncertain=true;
  const python=path.resolve('../../../Environment/Toolchains/python-embed/3.13.17/python.exe');
  const r=spawnSync(python,['-I','-B','-X','utf8','-'],{env,input,encoding:'utf8',windowsHide:true});
  uncertain=!!r.error||!!r.signal||!Number.isInteger(r.status);
  assert.ifError(r.error);
  assert.equal(r.status,0,r.stderr);
 },{retainScratch:()=>uncertain});
});

test('Isolated Decky comparison reads only the local reader and rejects invalid archives',async()=>{
 const input=String.raw`
import os,runpy,zipfile,sys
from pathlib import Path
from unittest.mock import patch
suite=runpy.run_path('tools/decky_recovery_suite.py')
root=Path(os.environ['TEMP']).resolve()
source=root/'archive.zip'
pair={name:dict(accepted=False,sha256=c*64,reason='refused') for name,c in [('client','a'),('ui','b')]}
failure=dict(clientSha256='a'*64,uiSha256='b'*64,clientReason='refused',uiReason='refused',
             beforeMemoryRead=True,publisherCalls=0)
field=dict(verdict='CARD_RECOVERY_FAILED',dualRefusal=failure)
compare=suite['compare_field']
assert compare(pair,field)['wake']['reproduced'] is True
assert compare(dict(pair,ui=dict(pair['ui'],accepted=True)),field)['wake']['reproduced'] is False
for bad in ({},{'client':pair['client']},dict(pair,ui=dict(pair['ui'],accepted=0))):
    try:compare(bad,field)
    except ValueError:pass
    else:raise AssertionError('partial module evidence accepted')
def reject(message):
    try:suite['compare_archive'](source,pair)
    except ValueError as e:assert message in str(e),str(e)
    else:raise AssertionError('invalid comparison accepted')
reject('missing comparison archive')
source.write_bytes(b'not a zip')
reject('invalid or oversized')
with zipfile.ZipFile(source,'w') as z:
    z.writestr('steam_wake_relogin_readback.py','raise AssertionError("not an input module")')
original=source.read_bytes()
with patch.dict(sys.modules,steam_wake_relogin_readback=None):
    reject('missing, duplicate or large log-export-availability.json')
with patch.dict(suite['comparison_input'].__globals__,daily_stamp=lambda p:(1,2,256*1024**2+1,4)):
    reject('oversized')
assert source.read_bytes()==original
`;
 let uncertain=false;
 await withHwinfoFixtureOutput(null,'native-scratch',(_,env)=>{
  uncertain=true;
  const python=path.resolve('../../../Environment/Toolchains/python-embed/3.13.17/python.exe');
  const r=spawnSync(python,['-I','-B','-X','utf8','-'],{env,input,encoding:'utf8',windowsHide:true});
  uncertain=!!r.error||!!r.signal||!Number.isInteger(r.status);
  assert.ifError(r.error);
  assert.equal(r.status,0,r.stderr);
 },{retainScratch:()=>uncertain});
});

test('Decky child log caps merged output and rejects overflow even on exit zero',async()=>{
 const input=String.raw`
import os,runpy,sys,json
from pathlib import Path
suite=runpy.run_path('tools/decky_recovery_suite.py')
cap=suite['STEP_LOG_LIMIT']
assert cap==1048576
root=Path(os.environ['TEMP']).resolve()
# JSON diagnostics stay separate. Split output must not double the allowance.
before=set(root.iterdir())
for out,err,code in [(2,cap-2,0),(2,cap-1,0),(cap*3,cap*3,0),(2,4096,4)]:
    child="import sys;sys.stderr.buffer.write(b'E'*%d);sys.stdout.buffer.write(b'{}'+b' '*(%d-2));sys.exit(%d)"%(err,out,code)
    try:
        value=suite['capture_receipt']([sys.executable,'-I','-B','-c',child],dict(os.environ),10,cwd=root)
    except ValueError as e:
        if code:assert str(e)=='E'*1200
        else:assert out+err>cap and 'log exceeded' in str(e)
    else:assert not code and out+err==cap and value=='{}'
assert set(root.iterdir())==before
disk=runpy.run_path('tools/fixtures/decky_recovery/steam_disk_contract.py')
import subprocess
for leaf,exitcode,extra in [('discovery.log',0,0),('build.log',2,0),('read.log',1,0),('overflow.log',0,1)]:
    child="import os,sys;assert os.path.samefile('.',sys.argv[1]);sys.stderr.buffer.write(b'X'*"+str(cap+extra)+");sys.exit("+str(exitcode)+")"
    try:
        status,raw=disk['captured'](suite,root,leaf,[sys.executable,'-I','-B','-c',child,str(root)],
                                    timeout=10,allowed=(0,1) if leaf=='read.log' else (0,))
    except ValueError as exc:
        assert extra==1 and 'log exceeded' in str(exc)
    except subprocess.CalledProcessError as exc:
        assert exitcode==exc.returncode==2
    else:
        assert not extra and status==exitcode and exitcode in (0,1) and raw==b'X'*cap
    assert (root/leaf).stat().st_size==cap
    (root/leaf).unlink()
for i,extra in enumerate((-1,0,1,4*cap)):
    file=root/f'step-{i}.log'
    child="import sys;sys.stdout.buffer.write(b'A'*65536);sys.stdout.flush();sys.stderr.buffer.write(b'B'*"+str(cap-65536+extra)+");sys.exit("+str(7 if i==0 else 0)+")"
    try:
        status=suite['run_child']([sys.executable,'-I','-B','-c',child],dict(os.environ),10,file)
    except ValueError as error:
        assert extra>0 and 'log exceeded' in str(error)
    else:
        assert extra<=0 and status==(7 if i==0 else 0)
    assert file.read_bytes()==b'A'*65536+b'B'*(cap-65536+min(extra,0))
    file.unlink()
from unittest.mock import patch
save=suite['save']
target=root/'result.json'
tmp=target.with_suffix('.tmp')
limit=suite['REPORT_LIMIT']
assert limit==1048576
payload={'text':'测'*((limit-12)//3)}
payload['text']+='x'*(limit-len(json.dumps(payload,ensure_ascii=False,separators=(',',':')).encode())-1)
save(target,payload)
assert target.stat().st_size==limit and suite['read'](target)==payload
for issue in ('extra','invalid-number','occupied','replace-denied'):
    if issue=='occupied':tmp.write_bytes(b'other')
    try:
        if issue=='extra':save(target,dict(text=payload['text']+'x'))
        if issue=='invalid-number':save(target,dict(bad=float('nan')))
        if issue=='occupied':save(target,{})
        if issue=='replace-denied':
            with patch.object(Path,'replace',side_effect=PermissionError('denied')):
                save(target,{})
    except (ValueError,FileExistsError,PermissionError):pass
    else:raise AssertionError(issue)
    assert suite['read'](target)==payload
    if issue=='occupied':
        assert tmp.read_bytes()==b'other'
        tmp.unlink()
    assert not tmp.exists()
from types import SimpleNamespace
with patch.object(suite['shutil'],'disk_usage',return_value=SimpleNamespace(free=20*1024**3+1)):
    try:save(target,dict(status='FAIL'))
    except ValueError as e:assert 'space for report' in str(e)
    else:raise AssertionError('low-space report admitted')
    assert not tmp.exists() and suite['read'](target)==payload
    denied=root/'denied.log'
    try:suite['run_child']([sys.executable,'-I','-B','-c','print(42)'],dict(os.environ),10,denied)
    except ValueError as e:assert 'space for log' in str(e)
    else:raise AssertionError('low-space log admitted')
    assert denied.stat().st_size==0
# A different owner can edit the same inode without changing its timestamp.
pin=suite['report_pin'](target)
stamp=target.stat()
with target.open('r+b') as stream:stream.write(b'!')
os.utime(target,ns=(stamp.st_atime_ns,stamp.st_mtime_ns))
assert suite['daily_stamp'](target)==pin[0]
for expected in [pin,None]:
    try:save(target,{},expected)
    except ValueError as e:assert 'between steps' in str(e)
    else:raise AssertionError('changed report overwritten')
assert target.read_bytes()[:1]==b'!' and not tmp.exists()
target.unlink()
pin=save(target,dict(status='NEW'),None)
assert pin==suite['report_pin'](target)
real=suite['report_pin']
def corrupt(file):
    if file==tmp:
        with file.open('r+b') as stream:stream.write(b'!')
    return real(file)
with patch.dict(save.__globals__,report_pin=corrupt):
    try:save(target,dict(status='BAD'),pin)
    except ValueError as e:assert 'during publication' in str(e)
    else:raise AssertionError('corrupt staging published')
assert not tmp.exists() and real(target)==pin
save(target,dict(status='FAIL'))
assert suite['read'](target)==dict(status='FAIL')
`;
 let uncertain=false;
 await withHwinfoFixtureOutput(null,'native-scratch',(_,env)=>{
  uncertain=true;
  const python=path.resolve('../../../Environment/Toolchains/python-embed/3.13.17/python.exe');
  const r=spawnSync(python,['-I','-B','-X','utf8','-'],{env,input,encoding:'utf8',windowsHide:true});
  uncertain=!!r.error||!!r.signal||!Number.isInteger(r.status);
  assert.ifError(r.error);
  assert.equal(r.status,0,r.stderr);
 },{retainScratch:()=>uncertain});
});

test('standalone daily defaults rotate only eligible profiles; explicit evidence and managed plans stay unpacked',()=>{
 const python=path.resolve('../../../Environment/Toolchains/python-embed/3.13.17/python.exe');
 const base=path.resolve('../../../Testing/YMCC/Evidence/DeckyRecovery');
 const plan=(args,managed=false)=>{
  const env={...process.env};
  delete env.YMCC_SIM_MANAGED_RUN;
  if(managed)env.YMCC_SIM_MANAGED_RUN='plan-only';
  return spawnSync(python,['-I','-B','-X','utf8','tools/decky_recovery_suite.py','--plan',
    '--steam-sp',path.resolve('../../../Testing/YMCC/Workspace/unused.js'),...args],
    {env,encoding:'utf8',windowsHide:true,timeout:10000});
 };
 for(const profile of ['quick','wallpaper','browser','wake','controls','full']){
  const eligible=['quick','wallpaper','browser'].includes(profile);
  const args=profile==='quick'?[]:['--profile',profile];
  for(const [extra,managed,daily] of [[[],false,eligible],[[],true,false],[['--keep-run'],false,false],
                                      [['--keep-copies'],false,false]]){
   const r=plan([...args,...extra],managed);
   assert.equal(r.status,0,r.stderr);
   const data=JSON.parse(r.stdout);
   assert.equal(data.daily,daily);
   assert.equal(data.profile,profile);
   if(['wake','full'].includes(profile)){
    assert.equal(data.nativeDiskSource,'workspace');
    assert.equal(data.steps[0].name,'steam-disk');
    assert.equal(data.steps[0].argv.at(-1),path.resolve('../../../Testing/YMCC/Workspace/DeckyRecoveryInputs/steam'));
   }
   if(daily)assert.equal(data.successOutput,path.join(base,profile+'-latest.zip'));
   else{
    assert.equal(path.dirname(path.dirname(data.successOutput)),base);
    assert.equal(path.basename(data.successOutput),'result.json');
    assert.equal(fs.existsSync(path.dirname(data.successOutput)),false);
   }
  }
 }
 for(const bad of [['--daily','--keep-run'],['--daily','--keep-copies'],['--daily','--profile','full']])
  assert.notEqual(plan(bad).status,0);
});
