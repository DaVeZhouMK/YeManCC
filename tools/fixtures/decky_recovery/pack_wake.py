"""Pack one completed Decky wake scratch tree, with original paths and byte readback."""
from pathlib import Path
import hashlib
import json
import os
import re
import shutil
import stat
import sys
import zipfile

ROOT = Path('G:/YeManCC-Work')
EVIDENCE = ROOT/'Testing/YMCC/Evidence'
SIM = EVIDENCE/'Build/Sim'
STEPS = frozenset(('late-wake','timeout','negative','broadcast','classifier',
                   'classifier-handoff','public-dispatch','wake-admission-replay'))


def require(ok, message):
    if not ok:
        raise ValueError(message)


def ordinary(path, directory=False):
    require(path.is_absolute() and path.is_relative_to(ROOT) and '..' not in path.parts, 'outside workspace')
    for part in reversed((path,*path.parents)):
        info = part.lstat()
        require(not (info.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT), 'linked entry')
        if directory or part != path:
            require(stat.S_ISDIR(info.st_mode), 'expected directory')
        else:
            require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1, 'expected private file')
    return info


def sha(file):
    with file.open('rb') as stream:
        return hashlib.file_digest(stream,'sha256').hexdigest()


def completed(key):
    require(re.fullmatch(r'D4-[0-9]{8}-[0-9]{6}-[0-9a-f]{8}',key), 'bad run id')
    source = SIM/'Temp'/key
    owner = EVIDENCE/'DeckyRecovery'/key
    result = owner/'result.json'
    require(ordinary(result).st_size <= 8*1024**2, 'oversized receipt')
    raw = result.read_bytes()
    report = json.loads(raw)
    require(report.get('packWakeOnSuccess', True) is True, 'preserve unpacked wake copies')
    require(report['id']=='plugins.decky-reconnect' and report['status']=='PASS'
            and report['profile'] in ('wake','full') and Path(report['evidence'])==owner
            and len(report['steps'])==report['passed'], 'incomplete Decky run')
    completed_steps = set()
    for step in report['steps']:
        name = step['name']
        require(re.fullmatch(r'[a-zA-Z0-9_.-]+',name) and name not in completed_steps and
                step['status']=='PASS' and type(step['exit']) is int and step['exit']==0, 'incomplete step')
        log = owner/(name+'.log')
        ordinary(log)
        require(sha(log)==step['logHash'],'step log changed')
        if name in STEPS:
            require(any(Path(arg)==source/name for arg in step['argv']), 'wrong step owner')
        completed_steps.add(name)
    require(STEPS.issubset(completed_steps),'missing wake step')
    return source, result, raw


def catalog(source, archive=None):
    ordinary(source, True)
    files = {}
    dirs = {}
    size = 0
    def scan(folder):
        nonlocal size
        dirs[folder] = ordinary(folder,True).st_ino
        for item in folder.iterdir():
            if item==archive:
                continue
            require(len(files)+len(dirs)<2048,'scratch entry limit')
            if item.is_dir():
                scan(item)
                continue
            info = ordinary(item)
            size += info.st_size
            require(size <= 256*1024**2,'scratch byte limit')
            files[item] = (info.st_ino,info.st_size,info.st_mtime_ns,sha(item))
    scan(source)
    require({p.name for p in dirs if p.parent==source}==STEPS and
            all(p.parent!=source for p in files) and files,'unexpected native layout')
    return files,dirs


def pack_compilers(result,raw):
    owner=result.parent
    report=json.loads(raw)
    inputs={}
    for folder,stem in [('menu-native','native-menu-continuation'),('steam-parent','Fixture'),('steam-terminal','Fixture')]:
        step=next((r for r in report['steps'] if r['name']==folder),None)
        if step is None:
            continue
        require(any(Path(v)==owner/folder for v in step['argv']),'unexpected build folder')
        for ext in ('.exe','.obj'):
            file=owner/folder/(stem+ext)
            info=ordinary(file)
            require(0<info.st_size<=48*1024**2,'unexpected compiler artifact size')
            inputs[file]=(info.st_ino,info.st_size,info.st_mtime_ns,sha(file))
    require(inputs,'no compiler artifacts')
    target=owner/'compiler-artifacts.zip'
    with target.open('xb') as stream:
        with zipfile.ZipFile(stream,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=4) as archive:
            for file in inputs:
                archive.write(file,file.relative_to(owner).as_posix())
        stream.flush()
        os.fsync(stream.fileno())
    saved=ordinary(target)
    digest=sha(target)
    with zipfile.ZipFile(target) as archive:
        require(len(archive.infolist())==len(inputs),'compiler member count')
        for file,info in inputs.items():
            with archive.open(file.relative_to(owner).as_posix()) as member:
                require(hashlib.file_digest(member,'sha256').hexdigest()==info[-1],'compiler archive readback')
    def unchanged(file):
        current=ordinary(file)
        return inputs[file]==(current.st_ino,current.st_size,current.st_mtime_ns,sha(file))
    require(all(unchanged(file) for file in inputs) and result.read_bytes()==raw,'compiler output changed')
    require(os.path.samestat(saved,ordinary(target)) and sha(target)==digest,'compiler archive changed')
    for file in inputs:
        require(unchanged(file),'compiler artifact changed')
        file.unlink()
    return dict(archive=str(target),sha256=digest,originalBytes=sum(i[1] for i in inputs.values()),
                bytes=saved.st_size,files=len(inputs))


def pack(key):
    source, result, raw = completed(key)
    require(shutil.disk_usage(ROOT).free > 21*1024**3,'scratch space')
    files,dirs = catalog(source)
    compiler = pack_compilers(result,raw)
    paths = {p.relative_to(source).as_posix():p for p in files}
    for p in dirs:
        if p!=source:
            paths[p.relative_to(source).as_posix()+'/'] = p
    target = source/'native-cases.zip'
    with target.open('xb') as handle:
        with zipfile.ZipFile(handle,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=4) as archive:
            for name, path in sorted(paths.items()):
                ordinary(path,name.endswith('/'))
                archive.write(path,name)
        handle.flush()
        os.fsync(handle.fileno())
    saved = ordinary(target)
    digest = sha(target)
    with zipfile.ZipFile(target) as archive:
        require(archive.namelist()==sorted(paths),'archive members changed')
        for name, path in paths.items():
            if path in files:
                with archive.open(name) as stream:
                    require(hashlib.file_digest(stream,'sha256').hexdigest()==files[path][-1], 'archive readback failed')
    require(catalog(source,target)==(files,dirs) and result.read_bytes()==raw,'run changed during packing')
    require(os.path.samestat(saved,ordinary(target)) and sha(target)==digest, 'archive replaced')
    for path, snapshot in files.items():
        info = ordinary(path)
        require((info.st_ino,info.st_size,info.st_mtime_ns,sha(path))==snapshot, 'changed file')
        path.unlink()
    for folder in sorted(dirs,key=lambda p:-len(p.parts)):
        if folder!=source:
            require(ordinary(folder,True).st_ino==dirs[folder], 'changed directory')
            folder.rmdir()
    return dict(archive=str(target),sha256=digest,files=len(files),bytes=saved.st_size,
                originalBytes=sum(v[1] for v in files.values()),entriesRecovered=len(paths)-1,compiler=compiler)


if __name__=='__main__':
    lock = SIM/'.monitor-writer.lock'
    require(os.path.samestat(ordinary(lock),os.fstat(0)), 'storage writer required')
    require(len(sys.argv)==2,'one run required')
    print(json.dumps(pack(sys.argv[1])))
