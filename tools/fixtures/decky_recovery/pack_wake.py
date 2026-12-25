"""Pack one completed Decky wake scratch tree, with original paths and byte readback."""
from pathlib import Path
from contextlib import ExitStack, contextmanager
import hashlib
import io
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


PACK_INPUTS = tuple(Path(p) for p in (
    'tools/decky_recovery_suite.py',
    'tools/fixtures/decky_recovery/pack_wake.py',
    'tools/fixtures/decky_recovery/pack_wake.mjs',
    'tools/fixtures/hwinfo_fixture_output.mjs',
    'tools/ymcc_sim/optimization/fixture-storage.ps1',
))


def unique_fields(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, 'duplicate receipt field')
        result[key] = value
    return result


def confirm_pack_inputs(report):
    # Only inspect the fixed mainline files; receipt text cannot select paths.
    repo = ROOT/'Mainline/YeManCC-source/YeManCC'
    inputs = report.get('inputs')
    require(isinstance(inputs, dict), 'missing pack inputs')
    for relative in PACK_INPUTS:
        file = repo/relative
        require(ordinary(file).st_size <= 4*1024**2 and
                sha(file) == inputs.get(str(relative)), 'pack input missing or changed: '+str(relative))


def completed(key):
    require(re.fullmatch(r'D4-[0-9]{8}-[0-9]{6}-[0-9a-f]{8}',key), 'bad run id')
    source = SIM/'Temp'/key
    owner = EVIDENCE/'DeckyRecovery'/key
    result = owner/'result.json'
    require(ordinary(result).st_size <= 8*1024**2, 'oversized receipt')
    raw = result.read_bytes()
    report = json.loads(raw, object_pairs_hook=unique_fields)
    require(report.get('packWakeOnSuccess') is True, 'preserve unpacked wake copies')
    require(report['id']=='plugins.decky-reconnect' and report['status']=='PASS'
            and report['profile'] in ('wake','full') and Path(report['evidence'])==owner
            and len(report['steps'])==report['passed'], 'incomplete Decky run')
    confirm_pack_inputs(report)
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


MAX_PACKED = 16 * 1024**2

class SnapshotBuffer(io.BytesIO):
    def __init__(self, limit):
        super().__init__()
        self.limit = limit

    def write(self, data):
        require(self.tell() + len(data) <= self.limit, 'wake snapshot exceeds combined 16 MiB budget')
        return super().write(data)


@contextmanager
def publish(target, buffer):
    # Keep both CreateNew handles until the pair has passed readback. Never
    # reopen a pathname to discard data, or truncate after retirement starts.
    with buffer.getbuffer() as data, target.open('x+b', buffering=0) as stream:
        written = None
        try:
            written = stream.write(data)
            require(written == len(data), 'short archive write')
            os.fsync(stream.fileno())
            expected = hashlib.sha256(data).hexdigest()
            saved = ordinary(target)
            require(os.path.samestat(saved, os.fstat(stream.fileno())) and sha(target) == expected,
                    'archive changed after publishing')
            yield saved, expected
        except Exception:
            info = os.fstat(stream.fileno())
            # A different writer can shorten a valid ZIP to an exact prefix.
            # Compare the length to our own write, not just the buffer limit.
            owned_size = stream.tell() if written is None else written
            if (0 < info.st_size == owned_size <= len(data) and info.st_nlink == 1
                    and os.path.samestat(info, ordinary(target))):
                stream.seek(0)
                if (hashlib.file_digest(stream,'sha256').digest() == hashlib.sha256(data[:info.st_size]).digest()
                        and os.fstat(stream.fileno()).st_size == info.st_size):
                    stream.truncate(0)
                    os.fsync(stream.fileno())
            raise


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
    require(not os.path.lexists(target),'compiler archive already exists')
    buffer = SnapshotBuffer(MAX_PACKED)
    with zipfile.ZipFile(buffer,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=4) as archive:
        for file in inputs:
            archive.write(file,file.relative_to(owner).as_posix())
    def commit(pair):
        nonlocal saved, digest
        saved, digest = pair.enter_context(publish(target,buffer))
        with zipfile.ZipFile(target) as archive:
            require(len(archive.infolist())==len(inputs),'compiler member count')
            for file,info in inputs.items():
                with archive.open(file.relative_to(owner).as_posix()) as member:
                    require(hashlib.file_digest(member,'sha256').hexdigest()==info[-1],'compiler archive readback')
    saved = digest = None
    def unchanged(file):
        current=ordinary(file)
        return inputs[file]==(current.st_ino,current.st_size,current.st_mtime_ns,sha(file))
    def preflight():
        require(not os.path.lexists(target),'compiler archive already exists')
        require(all(unchanged(file) for file in inputs),'compiler output changed before publication')
    def retire():
        # Neither set of loose inputs may be retired until both archives
        # have closed and passed independent readback.
        require(all(unchanged(file) for file in inputs) and result.read_bytes()==raw,'compiler output changed')
        require(os.path.samestat(saved,ordinary(target)) and sha(target)==digest,'compiler archive changed')
        for file in inputs:
            require(unchanged(file),'compiler artifact changed')
            file.unlink()
        return dict(archive=str(target),sha256=digest,originalBytes=sum(i[1] for i in inputs.values()),
                    bytes=saved.st_size,files=len(inputs))
    return buffer.getbuffer().nbytes, preflight, commit, retire


def pack(key):
    source, result, raw = completed(key)
    require(shutil.disk_usage(ROOT).free > 21*1024**3,'scratch space')
    files,dirs = catalog(source)
    compiler_bytes, check_compilers, commit_compilers, retire_compilers = pack_compilers(result,raw)
    paths = {p.relative_to(source).as_posix():p for p in files}
    for p in dirs:
        if p!=source:
            paths[p.relative_to(source).as_posix()+'/'] = p
    target = source/'native-cases.zip'
    # Both ZIP central directories must fit before either file is created.
    buffer = SnapshotBuffer(MAX_PACKED - compiler_bytes)
    with zipfile.ZipFile(buffer,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=4) as archive:
        for name, path in sorted(paths.items()):
            ordinary(path,name.endswith('/'))
            archive.write(path,name)
    # A changed input or a late space shortage must not leave either ZIP
    # alongside the loose evidence. Keep all post-write checks as well.
    require(catalog(source)==(files,dirs),'native inputs changed before publication')
    check_compilers()
    require(completed(key)==(source,result,raw),'completion receipt changed')
    require(shutil.disk_usage(ROOT).free > 21*1024**3,'scratch space before publication')
    with ExitStack() as pair:
        saved, digest = pair.enter_context(publish(target,buffer))
        commit_compilers(pair)
        with zipfile.ZipFile(target) as archive:
            require(archive.namelist()==sorted(paths),'archive members changed')
            for name, path in paths.items():
                if path in files:
                    with archive.open(name) as stream:
                        require(hashlib.file_digest(stream,'sha256').hexdigest()==files[path][-1], 'archive readback failed')
    require(catalog(source,target)==(files,dirs) and result.read_bytes()==raw,'run changed during packing')
    require(os.path.samestat(saved,ordinary(target)) and sha(target)==digest, 'archive replaced')
    require(completed(key)==(source,result,raw),'completion receipt changed')
    compiler = retire_compilers()
    require(os.path.samestat(saved,ordinary(target)) and sha(target)==digest, 'archive changed during compiler retirement')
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
