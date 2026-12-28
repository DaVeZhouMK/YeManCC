"""Output boundary for the offline sleep fixtures; no implicit global temp."""
from pathlib import Path,PureWindowsPath
import hashlib,ntpath,os,re,shutil,stat,subprocess,sys,tempfile,weakref

windows_reserved=getattr(ntpath,'isreserved',lambda part:PureWindowsPath(part).is_reserved())
def checked_output(parser,workspace,raw,*,new_file=False,allow_leaf=False):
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
        if allow_leaf and part==target and stat.S_ISREG(info.st_mode):continue
        if not stat.S_ISDIR(info.st_mode):parser.error('output path must use directories')
    return target

def simulator_areas(parser, workspace):
    # Other checkouts have no local Run.ps1 policy or managed directory tree.
    if os.name != 'nt' or workspace != Path('G:/YeManCC-Work'):
        return None
    base = workspace/'Testing/YMCC/Evidence/Build/Sim'
    managed = os.environ.get('YMCC_SIM_MANAGED_RUN')
    if managed:
        run = checked_output(parser, workspace, managed)
        if not Path(managed).is_absolute() or run.parent != base/'Runs' or not run.is_dir():
            parser.error('FIXTURE_STORAGE_INVALID_RUN')
        return (run,)
    return (base/'Temp', base/'Runs')


def simulator_output(parser, workspace, raw):
    target = checked_output(parser, workspace, raw)
    areas = simulator_areas(parser, workspace)
    if areas and not any(parent in target.parents for parent in areas):
        parser.error('FIXTURE_STORAGE_OUTPUT_ESCAPE')
    return target


def require_scratch_space(workspace):
    # Use the same free-space floor as the local simulator. Do not scan the
    # entire evidence tree for every short-lived unit-test directory.
    if os.name == 'nt' and workspace == Path('G:/YeManCC-Work'):
        if shutil.disk_usage(workspace).free <= 20 * 1024**3:
            raise RuntimeError('FIXTURE_STORAGE_FREE_SPACE')


def scratch_parent(parser, workspace):
    areas = simulator_areas(parser, workspace)
    if areas:
        require_scratch_space(workspace)
        parent = checked_output(parser, workspace, areas[0])
        if len(areas) > 1:
            parent.mkdir(parents=True, exist_ok=True)
        return checked_output(parser, workspace, parent)
    preferred = checked_output(parser, workspace, workspace/'Temp')
    # A standalone checkout may not have a Temp directory; don't fall back to system temp.
    return preferred if preferred.is_dir() else workspace


def project_workspace(project):
    return (project.parents[2] if tuple(p.name.lower() for p in project.parents[:2]) ==
            ('yemancc-source', 'mainline') else project)


def publish_new_text(output, contents, validate_output):
    stage = None
    try:
        with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=output.parent,
                                         prefix='.ymcc-report-', suffix='.tmp', delete=False) as stream:
            stage = Path(stream.name)
            stream.write(contents)
            stream.flush()
            os.fsync(stream.fileno())
        validate_output()
        # Windows rename refuses an existing target; POSIX rename replaces it.
        if os.name == 'nt':
            os.rename(stage, output)
        else:
            os.link(stage, output)
    finally:
        if stage is not None:
            stage.unlink(missing_ok=True)


def checked_scratch_prefix(prefix):
    if not isinstance(prefix, str) or re.fullmatch(r'[A-Za-z0-9_-]+', prefix) is None:
        raise ValueError('scratch prefix must be a nonempty leaf label')
    return prefix


def _reserve_slot(boundary, workspace, scratch, prefix):
    # A crash leaves at most one slot. Never adopt, empty or retry
    # an existing directory, even if it appears to be unused.
    owned = checked_output(boundary, workspace, scratch/(prefix+'slot'), allow_leaf=True)
    # Windows may report access denied instead of already exists
    # for a file occupying the directory name. Never open its data.
    if os.path.lexists(owned):
        raise RuntimeError('FIXTURE_STORAGE_PENDING_SCRATCH: '+str(owned))
    try:
        owned.mkdir(mode=0o700, exist_ok=False)
    except FileExistsError as error:
        raise RuntimeError('FIXTURE_STORAGE_PENDING_SCRATCH: '+str(owned)) from error
    return owned


class _FixtureTemporaryDirectory:
    """Keep the normal context-manager/name/cleanup API, but bind cleanup to the owner."""
    def __init__(self, boundary, workspace, scratch, prefix, *, single_slot=False):
        if single_slot:
            owned = _reserve_slot(boundary, workspace, scratch, prefix)
        else:
            owned = Path(tempfile.mkdtemp(prefix=prefix, dir=scratch))
        self.name = str(owned)
        self._cleanup = weakref.finalize(self, self._remove, boundary, workspace, scratch, owned, owned.lstat())

    @staticmethod
    def _remove(boundary, workspace, scratch, owned, identity):
        try:
            if (owned.parent != scratch or checked_output(boundary, workspace, owned).resolve(strict=True) != owned or
                    not os.path.samestat(identity, owned.lstat())):
                raise RuntimeError(f'refusing to clean relocated or replaced scratch: {owned}')
        except FileNotFoundError:
            return
        except ValueError as error:
            raise RuntimeError(f'refusing to clean relocated or replaced scratch: {owned}') from error
        shutil.rmtree(owned)

    def __enter__(self):
        return self.name

    def __exit__(self, *exc):
        self.cleanup()

    def cleanup(self):
        self._cleanup()


def fixture_temporary_directory(project, *, prefix, single_slot=False):
    prefix = checked_scratch_prefix(prefix)
    workspace = project_workspace(project)
    class Boundary:
        @staticmethod
        def error(message):
            raise ValueError(message)
    return _FixtureTemporaryDirectory(Boundary, workspace, scratch_parent(Boundary, workspace), prefix, single_slot=single_slot)


def run_ephemeral(parser,workspace,args,script,prefix,*,output_flag='--output-dir'):
    prefix=checked_scratch_prefix(prefix)
    scratch=scratch_parent(parser,workspace)
    # No finalizer: an interrupted child wait must leave the slot reserved.
    owned=_reserve_slot(parser,workspace,scratch,prefix)
    identity=owned.lstat()
    may_remove=True
    try:
        checked_output(parser,workspace,owned)
        command=[sys.executable,'-B',str(script),output_flag,str(owned/'run')]
        for key,value in vars(args).items():
            if key not in {'output_dir','output','ephemeral'} and value is not None and value is not False:
                command.append('--'+key.replace('_','-'))
                if value is not True:command.append(os.fspath(value))
        child_env=os.environ.copy()
        bind_output_environment(owned,child_env)
        # An interrupted wait is not an exit receipt. A compiler or its
        # descendant may still own files even if Python killed its direct child.
        may_remove=False
        try:
            result=subprocess.call(command,env=child_env)
            if type(result) is not int:
                raise RuntimeError('FIXTURE_CHILD_EXIT_UNCONFIRMED')
        except BaseException as error:
            if hasattr(error,'add_note'):
                error.add_note(f'FIXTURE_CHILD_UNCONFIRMED: scratch retained at {owned}')
            raise
        may_remove=True
        return result
    finally:
        if may_remove:
            if (owned.parent!=scratch or checked_output(parser,workspace,owned).resolve(strict=True)!=owned or
                    not os.path.samestat(identity,owned.lstat())):
                raise RuntimeError(f'refusing to clean relocated or replaced scratch: {owned}')
            shutil.rmtree(owned)


def private_output(workspace,script,args):
    # The outer writer owns the scratch directory, even when the worker exits
    # without running Python's context manager finalizers.
    if workspace!=Path('G:/YeManCC-Work') or os.environ.get('YMCC_SIM_MANAGED_RUN'):
        return
    if script.name not in ('tdp_parent_static_selftest.py','inputhost_shared_gate_mutation_selftest.py'):
        raise ValueError('unsupported private output')
    if os.environ.get('YMCC_RESIDENCY_RESERVED_OUTPUT') is not None:
        raise ValueError('missing reserved output argument')
    node=workspace/'Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe'
    launcher=Path(__file__).with_name('standalone.mjs')
    env=os.environ.copy()
    bind_output_environment(workspace/'Testing/YMCC/Evidence/Build/Sim/Temp',env)
    raise SystemExit(subprocess.call([node,launcher,script.name,'scratch','-',sys.executable,*args],env=env))


def standalone_output(parser,workspace,target,script,*,allow_empty=False):
    """Return True only for the empty directory reserved by our Node parent."""
    if workspace!=Path('G:/YeManCC-Work') or os.environ.get('YMCC_SIM_MANAGED_RUN'):
        return False
    lock=workspace/'Testing/YMCC/Evidence/Build/Sim/.monitor-writer.lock'
    try:
        info=lock.lstat()
        inherited=stat.S_ISREG(info.st_mode) and info.st_nlink==1 and os.path.samestat(info,os.fstat(0))
    except OSError:
        inherited=False
    reserved=os.environ.pop('YMCC_RESIDENCY_RESERVED_OUTPUT',None)
    if reserved is not None:
        if not inherited or Path(reserved)!=target or not target.is_dir() or any(target.iterdir()):
            parser.error('FIXTURE_STORAGE_INVALID_RESERVATION')
        bind_output_environment(target)
        return True
    if inherited:
        return False
    node=workspace/'Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe'
    launcher=Path(__file__).with_name('standalone.mjs')
    mode='empty' if allow_empty and target.is_dir() else 'fresh'
    raise SystemExit(subprocess.call([str(node),str(launcher),script.name,mode,str(target),sys.executable,*sys.argv[1:]]))


def reserve_output(parser,workspace,raw,*,parents=False):
    out=checked_output(parser,workspace,raw)
    try:out.mkdir(parents=parents)
    except OSError as error:parser.error(f'cannot reserve new output directory: {error}')
    bind_output_environment(out)
    return out


def retire_native_wake_build(parser, workspace, out, *, retain=False, stem='sleep_non_user_wake_native_selftest',
                             allow_missing=False, linked_record=False, expected_executable=None):
    """Fingerprint and optionally retire the fixed two leaves of a sleep fixture."""
    if stem not in ('sleep_non_user_wake_native_selftest', 'selftest', 'sleep-device-change', 'static_schedule',
                    'sleep_recovery_api_selftest'):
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

    suffixes=('.exe', '.obj')
    if expected_executable is not None:
        if linked_record or retain or allow_missing:
            raise ValueError('unexpected executable retirement options')
        suffixes=('.exe',)
    for suffix in suffixes:
        path = out / (stem + suffix)
        try:
            before = path.lstat()
        except FileNotFoundError:
            if allow_missing:
                continue
            raise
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
        row=dict(name=path.name, bytes=before.st_size, sha256=digest, retired=False)
        if suffix=='.exe' and (linked_record or expected_executable is not None):
            row['identity']=[before.st_dev,before.st_ino,getattr(before,'st_birthtime_ns',before.st_ctime_ns)]
        artifacts.append((path, before, row))
    if expected_executable is not None:
        if artifacts[0][2]!=expected_executable or os.path.lexists(out/(stem+'.obj')):
            raise RuntimeError('native wake build changed during execution')
    if linked_record:
        if retain or allow_missing or len(artifacts)!=2:
            raise ValueError('linked retirement requires both build artifacts')
        import json
        with (out/'linked-artifacts.json').open('x',encoding='utf-8') as record:
            json.dump({'stage':'linked','files':[{k:v for k,v in row.items() if k!='retired'}
                       for _,_,row in artifacts]},record)
    if not retain:
        for path, before, receipt in artifacts:
            if linked_record and path.suffix=='.exe':
                continue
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
    env['PYTHONDONTWRITEBYTECODE']='1'
    env.pop('PYTHONPYCACHEPREFIX',None)
