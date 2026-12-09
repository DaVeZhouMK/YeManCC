"""Output boundary for the offline sleep fixtures; no implicit global temp."""
from pathlib import Path,PureWindowsPath
import hashlib,ntpath,os,re,shutil,stat,subprocess,sys,tempfile

windows_reserved=getattr(ntpath,'isreserved',lambda part:PureWindowsPath(part).is_reserved())
def checked_output(parser,workspace,raw,*,new_file=False):
    # Check Win32 spelling before Path/resolve can erase aliases or follow links.
    raw=os.fspath(raw)
    drive,tail=os.path.splitdrive(raw)
    parts=re.split(r'[/\\]',tail[1:] if tail.startswith(('/', '\\')) else tail)
    if ((drive and (not re.fullmatch(r'[a-zA-Z]:',drive) or not tail.startswith(('/', '\\'))))
        or (not drive and tail.startswith(('/', '\\')) and os.name=='nt')
        or any(not part or part.endswith((' ','.')) or re.search(r'[<>:"|?*%&^!\x00-\x1f]',part)
               or windows_reserved(part) for part in parts)):
        parser.error('unsupported output path spelling')
    target=Path(raw).absolute()
    if not target.is_relative_to(workspace) or target==workspace:
        parser.error('output file must be new and inside the workspace' if new_file else
                     'output directory must be new and inside the workspace')
    # Include the workspace and its ancestors; never resolve away a junction.
    for part in reversed((target,*target.parents)):
        try:info=part.lstat()
        except FileNotFoundError:continue
        except OSError as error:parser.error(f'cannot inspect output path: {error}')
        if stat.S_ISLNK(info.st_mode) or getattr(info,'st_file_attributes',0)&stat.FILE_ATTRIBUTE_REPARSE_POINT:
            parser.error('output path must not contain a symlink or reparse point')
        if new_file and part==target:parser.error('output file already exists')
        if not stat.S_ISDIR(info.st_mode):parser.error('output path must use directories')
    return target

def scratch_parent(parser, workspace):
    preferred = checked_output(parser, workspace, workspace/'Temp')
    # A standalone checkout may not have a Temp directory; don't fall back to system temp.
    return preferred if preferred.is_dir() else workspace


def project_workspace(project):
    return (project.parents[2] if tuple(p.name.lower() for p in project.parents[:2]) ==
            ('yemancc-source', 'mainline') else project)


def checked_scratch_prefix(prefix):
    if not isinstance(prefix, str) or re.fullmatch(r'[A-Za-z0-9_-]+', prefix) is None:
        raise ValueError('scratch prefix must be a nonempty leaf label')
    return prefix


def fixture_temporary_directory(project, *, prefix):
    prefix = checked_scratch_prefix(prefix)
    workspace = project_workspace(project)
    class Boundary:
        @staticmethod
        def error(message):
            raise ValueError(message)
    return tempfile.TemporaryDirectory(prefix=prefix, dir=scratch_parent(Boundary, workspace))


def run_ephemeral(parser,workspace,args,script,prefix,*,output_flag='--output-dir'):
    prefix=checked_scratch_prefix(prefix)
    scratch=scratch_parent(parser,workspace)
    owned=Path(tempfile.mkdtemp(prefix=prefix,dir=scratch))
    identity=owned.lstat()
    try:
        checked_output(parser,workspace,owned)
        command=[sys.executable,'-B',str(script),output_flag,str(owned/'run')]
        for key,value in vars(args).items():
            if key not in {'output_dir','output','ephemeral'} and value is not None and value is not False:
                command.append('--'+key.replace('_','-'))
                if value is not True:command.append(os.fspath(value))
        child_env=os.environ.copy()
        bind_output_environment(owned,child_env)
        return subprocess.call(command,env=child_env)
    finally:
        if (owned.parent!=scratch or checked_output(parser,workspace,owned).resolve(strict=True)!=owned or
                not os.path.samestat(identity,owned.lstat())):
            raise RuntimeError(f'refusing to clean relocated or replaced scratch: {owned}')
        shutil.rmtree(owned)


def reserve_output(parser,workspace,raw,*,parents=False):
    out=checked_output(parser,workspace,raw)
    try:out.mkdir(parents=parents)
    except OSError as error:parser.error(f'cannot reserve new output directory: {error}')
    bind_output_environment(out)
    return out


def retire_native_wake_build(parser, workspace, out, *, retain=False, stem='sleep_non_user_wake_native_selftest'):
    """Fingerprint and optionally retire the fixed two leaves of a sleep fixture."""
    if stem not in ('sleep_non_user_wake_native_selftest', 'selftest', 'sleep-device-change'):
        raise ValueError('unexpected sleep fixture build stem')
    out = checked_output(parser, workspace, out)
    artifacts = []

    def regular(info):
        return (stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and
                not getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)

    def unchanged(before, current, *, path_to_handle=False):
        return (regular(current) and os.path.samestat(before, current) and
                before.st_size == current.st_size and before.st_mtime_ns == current.st_mtime_ns and
                (path_to_handle and os.name == 'nt' or before.st_ctime_ns == current.st_ctime_ns))

    for suffix in ('.exe', '.obj'):
        path = out / (stem + suffix)
        before = path.lstat()
        if not regular(before) or path.resolve(strict=True) != path:
            raise RuntimeError(f'unexpected native wake build artifact: {path}')
        with path.open('rb') as file:
            # On Windows lstat and fstat can expose different ctime semantics.
            opened = os.fstat(file.fileno())
            if not unchanged(before, opened, path_to_handle=True):
                raise RuntimeError(f'native wake build artifact changed before hashing: {path}')
            digest = hashlib.file_digest(file, 'sha256').hexdigest()
            if not unchanged(opened, os.fstat(file.fileno())):
                raise RuntimeError(f'native wake build artifact changed during hashing: {path}')
        artifacts.append((path, before, dict(name=path.name, bytes=before.st_size, sha256=digest, retired=False)))
    if not retain:
        for path, before, receipt in artifacts:
            checked_output(parser, workspace, out)
            if path.resolve(strict=True) != path or not unchanged(before, path.lstat()):
                raise RuntimeError(f'native wake build artifact changed before cleanup: {path}')
            path.unlink()
            receipt['retired'] = True
    return [receipt for _, _, receipt in artifacts]


def bind_output_environment(out,env=None):
    if env is None:env=os.environ
    for name in ('TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'):
        env[name]=str(out)
    # Node and MSVC inherited switches can redirect writes away from the fixture.
    for name in ('NODE_OPTIONS','NODE_V8_COVERAGE','NODE_COMPILE_CACHE','CL','_CL_','LINK','_LINK_'):
        env.pop(name,None)
    env['NODE_DISABLE_COMPILE_CACHE']='1'
