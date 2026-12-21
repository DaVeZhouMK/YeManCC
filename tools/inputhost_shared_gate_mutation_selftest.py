"""Mutate only a bounded temporary copy of the candidate."""
import argparse, datetime, json, os, runpy, shutil, stat, subprocess
from pathlib import Path

tools=Path(__file__).resolve().parent
workspace=tools.parents[3]
scope=runpy.run_path(str(tools/'fixtures/sleep_residency/output_scope.py'))
ap=argparse.ArgumentParser()
ap.add_argument('candidate')
ap.add_argument('output',nargs='?',help='fresh report directory, omitted for temporary output')
ap.add_argument('--build-manifest',default=str(workspace/'Build/Validation/opt-gate/BUILD__build.json'))
args=ap.parse_args()
source=scope['checked_output'](ap,workspace,args.candidate)
manifest=scope['checked_output'](ap,workspace,args.build_manifest,allow_leaf=True)
out=scope['simulator_output'](ap,workspace,args.output) if args.output is not None else None
if out is not None:
    if source in out.parents or out in source.parents or source==out:
        ap.error('candidate and output must be separate')
    if out.exists() and 'YMCC_RESIDENCY_RESERVED_OUTPUT' not in os.environ:
        ap.error('output already exists')
if not manifest.is_file() or manifest.stat().st_size>8*1024**2:
    ap.error('missing or oversized build manifest')
try:
    capture=json.loads(manifest.read_text(encoding='utf-8-sig'))
except ValueError:
    ap.error('invalid build manifest')
if not isinstance(capture,dict) or not isinstance(capture.get('artifacts'),list) or not capture['artifacts']:
    ap.error('missing build artifacts')

# Reserve space for receipts, logs and transient duplicate DLLs.
entries=[]
total=0
def inventory(folder):
    global total
    for item in folder.iterdir():
        info=item.lstat()
        if info.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            ap.error('candidate contains reparse point')
        directory=stat.S_ISDIR(info.st_mode)
        if not directory and not stat.S_ISREG(info.st_mode):
            ap.error('unsupported candidate file')
        total+=info.st_size
        if total>1536*1024**2 or len(entries)>=4000:
            ap.error('candidate exceeds copy budget')
        entries.append((item,directory,info))
        if directory:
            inventory(item)

shared=Path('PowerControl/ymcc-shared-runtime')
gamepad=Path('PowerControl/feature-assets/virtual-gamepad')
names=('Newtonsoft.Json.dll','Nefarius.Utilities.DeviceManagement.dll')
if not source.is_dir():
    ap.error('missing candidate')
inventory(source)
if not (source/gamepad).is_dir() or not (source/'YeManCC').is_dir():
    ap.error('invalid candidate layout')
for name in names:
    dll=source/shared/name
    if not dll.is_file() or not 0<dll.stat().st_size<=32*1024**2:
        ap.error('missing or oversized shared DLL')
if shutil.disk_usage(workspace).free<22*1024**3:
    ap.error('insufficient scratch space')
if out is None:
    import sys
    parent=scope['scratch_parent'](ap,workspace)
    if parent==source or source in parent.parents:
        ap.error('candidate contains managed scratch')
    scope['private_output'](workspace,Path(__file__),[str(source),'--build-manifest',str(manifest)])
    with scope['_FixtureTemporaryDirectory'](ap,workspace,parent,'vg-gate-') as scratch:
        env=os.environ.copy()
        scope['bind_output_environment'](Path(scratch),env)
        raise SystemExit(subprocess.call([sys.executable,'-B',__file__,str(source),str(Path(scratch)/'run'),
                                          '--build-manifest',str(manifest)],env=env))
if not scope['standalone_output'](ap,workspace,out,Path(__file__)):
    scope['reserve_output'](ap,workspace,out,parents=True)

def copy_candidate(root):
    for item,directory,info in entries:
        scope['checked_output'](ap,workspace,item,allow_leaf=True)
        dest=root/item.relative_to(source)
        if directory:
            dest.mkdir()
            continue
        with item.open('rb') as src,dest.open('xb') as dst:
            if not os.path.samestat(info,os.fstat(src.fileno())):
                raise ValueError('candidate replaced')
            left=info.st_size
            while left:
                block=src.read(min(left,1024**2))
                if not block:
                    raise ValueError('candidate shrank')
                dst.write(block)
                left-=len(block)
            if src.read(1):
                raise ValueError('candidate grew')

powershell=str(Path(os.environ['SystemRoot'])/'System32/WindowsPowerShell/v1.0/powershell.exe')
rows=[]
def run(case,expected):
 for kind in ('gate','packaging'):
  if kind=='gate':
   cmd=[powershell,'-NoProfile','-ExecutionPolicy','Bypass','-File',str(tools/'opt-inheritance-gate.ps1'),'-Mode','Gate','-Stage','package','-BuildManifest',str(manifest),'-WorkspaceRoot',str(workspace),'-AppDirOverride',str(root/'YeManCC'),'-WebDirOverride',str(root/'YeManCC'),'-PcDirOverride',str(vg),'-Out',str(out/f'{case}-gate.json')]
  else:cmd=[powershell,'-NoProfile','-ExecutionPolicy','Bypass','-File',str(tools/'inputhost_shared_packaging_selftest.ps1'),'-CandidateRoot',str(root)]
  before=datetime.datetime.now().astimezone().isoformat();result=subprocess.run(cmd,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=90)
  log=out/f'{case}-{kind}.log';log.write_bytes(result.stdout[-65536:])
  valid=result.returncode==0 and (b'GATE_OK' if kind=='gate' else b'PACKAGING_SHARED_RUNTIME_PASS') in result.stdout
  if not expected:
   message=b' '.join(result.stdout.split())
   duplicate=case=='local-duplicate'
   if kind=='packaging':
    marker=b'Unexpected local shared fallback duplicate' if duplicate else b'Staged shared runtime missing or changed'
   elif duplicate:
    marker=b'Thin production contains unexpected local duplicate'
   elif case in ('missing','wrong-name'):
    marker=b'artifact absent at package: sdk-dll|Newtonsoft.Json.dll'
   else:
    marker=b'Pinned shared sdk artifact hash mismatch'
   valid=result.returncode in (1,8) and marker in message and (b'Newtonsoft.Json' in message or case=='swapped-name-pins' and b'Nefarius.Utilities' in message)
  rows.append({'case':case,'kind':kind,'command':cmd,'exitCode':result.returncode,'expectedPass':expected,'assertionPass':valid,'log':str(log),'startedAt':before,'completedAt':datetime.datetime.now().astimezone().isoformat(),'deviceAccessed':False})
  if not valid:raise AssertionError((case,kind,result.returncode,result.stdout[-1200:]))

def safe(p):
    if not scope['checked_output'](ap,workspace,p,allow_leaf=True).is_relative_to(root):
        raise ValueError('outside private candidate')

complete=False
try:
    with scope['_FixtureTemporaryDirectory'](ap,workspace,out,'fixture-') as temp:
        root=Path(temp)
        copy_candidate(root)
        hc=root/'PowerControl/ymcc-shared-runtime'
        vg=root/'PowerControl/feature-assets/virtual-gamepad'
        a=hc/'Newtonsoft.Json.dll';b=hc/'Nefarius.Utilities.DeviceManagement.dll'
        a_bytes=a.read_bytes();b_bytes=b.read_bytes()
        run('positive',True)
        safe(a);a.unlink();run('missing',False);a.write_bytes(a_bytes)
        safe(a);a.write_bytes(a_bytes[:-1]+bytes([a_bytes[-1]^1]));run('tampered',False);a.write_bytes(a_bytes)
        safe(a);safe(b);a.write_bytes(b_bytes);b.write_bytes(a_bytes);run('swapped-name-pins',False);a.write_bytes(a_bytes);b.write_bytes(b_bytes)
        dup=vg/a.name;safe(dup);dup.write_bytes(a_bytes);run('local-duplicate',False);dup.unlink()
        renamed=hc/(a.name+'.wrong-name');safe(renamed);a.rename(renamed);run('wrong-name',False);renamed.rename(a)
        run('restored-positive',True)
    complete=len(rows)==14 and all(r['assertionPass'] for r in rows)
finally:
    with (out/'result.json').open('x',encoding='utf-8') as report:
        json.dump(dict(cases=rows,hardwareWrites=False,targetCodeExecuted=False,
                       allAssertionsPass=complete),report,ensure_ascii=False,indent=2)
if not complete:
    raise AssertionError('incomplete checks')
print('SHARED_GATE_PACKAGING_SELFTEST',len(rows),'checks PASS_NOT_DEVICE_PASS')
