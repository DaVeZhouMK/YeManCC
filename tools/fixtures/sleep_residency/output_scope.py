"""Output boundary for the offline sleep fixtures; no implicit global temp."""
from pathlib import Path,PureWindowsPath
import ntpath,os,re,shutil,stat,subprocess,sys,tempfile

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

def run_ephemeral(parser,workspace,args,script,prefix,*,output_flag='--output-dir'):
    preferred=checked_output(parser,workspace,workspace/'Temp')
    # Clean checkouts have no Temp. Keep a single owned directory directly
    # inside that workspace instead of creating a persistent parent or using OS temp.
    scratch=preferred if preferred.is_dir() else workspace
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


def bind_output_environment(out,env=None):
    if env is None:env=os.environ
    for name in ('TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'):
        env[name]=str(out)
    # Node and MSVC inherited switches can redirect writes away from the fixture.
    for name in ('NODE_OPTIONS','NODE_V8_COVERAGE','NODE_COMPILE_CACHE','CL','_CL_','LINK','_LINK_'):
        env.pop(name,None)
    env['NODE_DISABLE_COMPILE_CACHE']='1'
