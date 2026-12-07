#!/usr/bin/env python3
"""Compiled helper regression, entirely inside a caller-selected fixture directory.
No real games, AppData, anti-cheat services or Steam settings are modified.
"""
import argparse
import configparser
import hashlib
import importlib.util
import json
import os
import re
import shutil
from pathlib import Path
import subprocess
import time

parser = argparse.ArgumentParser()
parser.add_argument('--helper', required=True)
parser.add_argument('--fixtures', required=True)
parser.add_argument('--job-timeout', action='store_true', help='Force a timeout of an isolated in-flight helper on Windows')
parser.add_argument('--native-job-fixture', type=Path, help='Use the compiled production Job finalizer for both in-flight cases')
parser.add_argument('--official-dx12-sr', type=Path, help='Extracted OptiScaler v0.9.5 final AMD DX12 SR DLL')
parser.add_argument('--legacy-helper', type=Path, help='Run only the mixed-version power contract against this older packaged helper')
parser.add_argument('--native-launch-fixture', type=Path, help='Use the production Native handle-list launcher in the mixed-version test')
parser.add_argument('--native-launch-inflight', action='store_true', help='Run only the in-flight rollback through the Native launcher and finalizer')
args = parser.parse_args()
root = Path(args.fixtures).resolve()
if args.native_launch_fixture:
    workspace = Path('G:/YeManCC-Work').resolve(strict=True)
    args.native_launch_fixture = args.native_launch_fixture.resolve(strict=True)
    if bool(args.legacy_helper) == args.native_launch_inflight or os.name != 'nt' or not all(p.is_relative_to(workspace) for p in (
        root, args.native_launch_fixture, Path(args.helper).resolve(strict=True),
        *(p.resolve(strict=True) for p in (args.legacy_helper,) if p),
    )):
        parser.error('Native launcher requires mixed-version or in-flight mode and inputs under G:/YeManCC-Work')
if args.native_launch_inflight and (not args.native_launch_fixture or args.job_timeout or args.native_job_fixture or args.official_dx12_sr):
    parser.error('Native in-flight mode requires only the Native launcher and isolated helper inputs')
root.mkdir(parents=True, exist_ok=not (args.legacy_helper or args.native_launch_inflight))
helper = Path(args.helper).resolve()
source_root = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('opti_fixture_util', source_root / 'tools/optiscaler_selftest.py')
util = importlib.util.module_from_spec(spec)
spec.loader.exec_module(util)
roaming = root / 'Roaming'
cache = roaming / 'OptiscalerClient/Cache'
legacy = util.package(cache, '0.9.5-pre4')
util.dll(cache / 'Extras/FSR_4.1.1b/amd_fidelityfx_upscaler_dx12.dll', b'fixture-int8')
util.dll(cache / 'OptiPatcher/0.41/OptiPatcher.asi')
game = root / 'Game'
game.mkdir(exist_ok=True)
(game / 'start_protected_game.exe').write_bytes(b'fixture-anticheat-not-executable')
(game / 'Game.exe').write_bytes(b'fixture-game-not-executable')
original = {str(p.relative_to(game)): p.read_bytes() for p in game.rglob('*') if p.is_file()}
env = dict(os.environ, APPDATA=str(roaming), LOCALAPPDATA=str(root / 'Local'))
# A caller's import/build environment must not alter the frozen helper runtime.
env.pop('PYTHONPATH', None)
if args.native_launch_fixture:
    temp = root / 'Temp'
    temp.mkdir()
    env.update(TEMP=str(temp), TMP=str(temp), TMPDIR=str(temp))
cases = []
inflight = None
forced_timeout = None
native_finish = None
if args.native_job_fixture:
    import ctypes
    native_finish = ctypes.WinDLL(str(args.native_job_fixture.resolve())).finish_owned_job
    native_finish.argtypes = (ctypes.c_void_p,) * 3
    native_finish.restype = None

def snapshot():
    return {str(p.relative_to(game)): p.read_bytes() for p in game.rglob('*') if p.is_file()}

def run(arguments, expected, startup=None, image=None):
    process = subprocess.run([str(image or helper), 'optiscaler', *arguments], env=env, cwd=root,
                             capture_output=True, text=True, timeout=30,
                             startupinfo=startup, close_fds=True,
                             creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
    assert process.returncode == expected, (arguments, process.returncode, process.stdout, process.stderr)
    return json.loads(process.stdout)

def run_with_power(arguments, revoked, *, image=None, expected=None):
    if args.native_launch_fixture:
        image = image or helper
        command = subprocess.list2cmdline([str(image), 'optiscaler', *arguments])
        process = subprocess.run([str(args.native_launch_fixture), '1' if revoked else '0', str(image), command],
                                 env=env, cwd=root, capture_output=True, text=True, timeout=30,
                                 creationflags=subprocess.CREATE_NO_WINDOW)
        code = (7 if revoked else 0) if expected is None else expected
        assert process.returncode == code, (arguments, process.returncode, process.stdout, process.stderr)
        return json.loads(process.stdout)
    import _winapi
    event = _winapi.CreateEventW(0, True, revoked, None)
    child = None
    try:
        parent = _winapi.GetCurrentProcess()
        child = _winapi.DuplicateHandle(parent, event, parent, 0x00100000, True, 0)
        startup = subprocess.STARTUPINFO(lpAttributeList={'handle_list': [child]})
        code = (7 if revoked else 0) if expected is None else expected
        return run([*arguments, '--ymcc-power-event=' + str(child)], code, startup, image)
    finally:
        if child is not None:
            _winapi.CloseHandle(child)
        _winapi.CloseHandle(event)

if args.legacy_helper:
    legacy_helper = args.legacy_helper.resolve(strict=True)
    source_pins = {str(path): hashlib.sha256(path.read_bytes()).hexdigest() for path in (legacy_helper, helper)}
    assert len(set(source_pins.values())) == 2, 'Need distinct older and current helper images'
    if args.native_launch_fixture:
        source_pins[str(args.native_launch_fixture)] = hashlib.sha256(args.native_launch_fixture.read_bytes()).hexdigest()
    install = ['install', str(game), '--backend', 'fsr', '--acknowledge-anticheat-risk']
    restore = ['uninstall', str(game)]
    checks = []
    for revoked in (False, True):
        denied = run_with_power(install, revoked, image=legacy_helper, expected=7)
        assert not denied['ok'] and 'unknown/incomplete optiscaler option: --ymcc-power-event=' in denied['msgs'][0], denied
        assert snapshot() == original and not (roaming / 'YeManCC' / 'optiscaler_backups').exists()
        checks.append({'helper': 'legacy', 'action': 'install', 'revoked': revoked, 'exitCode': 7, 'gameUnchanged': True})
    installed = run(install, 0, image=legacy_helper)
    assert installed['ok'] and (game / 'OptiScaler.ini').exists()
    committed = snapshot()
    backup = Path(installed['backup']).resolve(strict=True)
    assert backup.is_relative_to(root)
    def ledger_snapshot():
        return {p.relative_to(backup): p.read_bytes() for p in backup.rglob('*') if p.is_file()}
    ledger = ledger_snapshot()
    assert Path('manifest.json') in ledger
    for revoked in (False, True):
        denied = run_with_power(restore, revoked, image=legacy_helper, expected=7)
        assert not denied['ok'] and 'unknown/incomplete optiscaler option: --ymcc-power-event=' in denied['msgs'][0], denied
        assert snapshot() == committed and ledger_snapshot() == ledger
        checks.append({'helper': 'legacy', 'action': 'uninstall', 'revoked': revoked, 'exitCode': 7,
                       'gameAndLedgerUnchanged': True})
    denied = run_with_power(restore, revoked=True)
    assert not denied['ok'] and 'OPT_POWER_RETIRED' in denied['msgs'][0], denied
    assert snapshot() == committed and ledger_snapshot() == ledger
    checks.append({'helper': 'current', 'action': 'uninstall', 'revoked': True, 'exitCode': 7,
                   'gameAndLedgerUnchanged': True})
    assert run_with_power(restore, revoked=False)['ok'] and snapshot() == original and not backup.exists()
    checks.append({'helper': 'current', 'action': 'uninstall', 'revoked': False, 'exitCode': 0,
                   'gameRestored': True, 'ledgerRetired': True})
    assert all(hashlib.sha256(Path(path).read_bytes()).hexdigest() == digest for path, digest in source_pins.items())
    result = {'pass': True, 'checks': checks, 'imageSha256': source_pins,
              'scope': 'Real packaged helpers and Windows inherited event, direct CLI only; isolated synthetic game and AppData'}
    if args.native_launch_fixture:
        result['scope'] = 'Scoped mixed-version CLI via the production Native handle-list launcher; isolated synthetic game and AppData; no WebView or dispatch admission'
    (root / 'RESULT.json').write_text(json.dumps(result, indent=2), encoding='utf-8')
    print(json.dumps(result, ensure_ascii=True, indent=2))
    raise SystemExit(0)

def owned_windows_job():
    import ctypes
    from ctypes import wintypes

    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    H, D, B = wintypes.HANDLE, wintypes.DWORD, wintypes.BOOL

    class ThreadEntry(ctypes.Structure):
        _fields_ = [('size', D), ('usage', D), ('tid', D), ('pid', D),
                    ('basePriority', wintypes.LONG), ('deltaPriority', wintypes.LONG), ('flags', D)]

    def bind(name, result, *params):
        fn = getattr(kernel, name)
        fn.restype, fn.argtypes = result, params
        return fn

    create = bind('CreateJobObjectW', H, ctypes.c_void_p, wintypes.LPCWSTR)
    assign = bind('AssignProcessToJobObject', B, H, H)
    terminate = bind('TerminateJobObject', B, H, wintypes.UINT)
    snapshot_threads = bind('CreateToolhelp32Snapshot', H, D, D)
    first = bind('Thread32First', B, H, ctypes.POINTER(ThreadEntry))
    next_thread = bind('Thread32Next', B, H, ctypes.POINTER(ThreadEntry))
    open_thread = bind('OpenThread', H, D, B, D)
    thread_process = bind('GetProcessIdOfThread', D, H)
    suspend = bind('SuspendThread', D, H)
    close = bind('CloseHandle', B, H)

    def checked(value):
        if not value:
            raise ctypes.WinError(ctypes.get_last_error())
        return value

    def freeze(pid):
        handle = snapshot_threads(0x00000004, 0)
        if handle == ctypes.c_void_p(-1).value:
            raise ctypes.WinError(ctypes.get_last_error())
        count = 0
        try:
            entry = ThreadEntry(size=ctypes.sizeof(ThreadEntry))
            valid = first(handle, ctypes.byref(entry))
            while valid:
                if entry.pid == pid:
                    thread = checked(open_thread(0x0042, False, entry.tid))
                    try:
                        assert thread_process(thread) == pid
                        assert suspend(thread) == 0, 'fixture thread was already suspended or could not be suspended'
                        count += 1
                    finally:
                        close(thread)
                entry.size = ctypes.sizeof(entry)
                valid = next_thread(handle, ctypes.byref(entry))
        finally:
            close(handle)
        assert count > 0, 'no owned helper thread suspended'
        return count

    job = checked(create(None, None))
    return (lambda process: checked(assign(job, process)), freeze,
            lambda: checked(terminate(job, 1223)), lambda: close(job), job)


if os.name == 'nt':
    install_with_power = ['install', str(game), '--backend', 'fsr', '--acknowledge-anticheat-risk']
    remove_with_power = ['uninstall', str(game)]
    if not args.native_launch_inflight:
        denied = run_with_power(install_with_power, revoked=True)
        assert not denied['ok'] and 'OPT_POWER_RETIRED' in denied['msgs'][0] and snapshot() == original
        cases.append('Compiled install refuses a pre-signalled inherited event before writing')
        installed = run_with_power(install_with_power, revoked=False)
        assert installed['ok'] and (game / 'OptiScaler.ini').exists()
        committed = snapshot()
        manifest_path = Path(installed['backup']) / 'manifest.json'
        manifest_before = manifest_path.read_bytes()
        denied = run_with_power(remove_with_power, revoked=True)
        assert not denied['ok'] and 'OPT_POWER_RETIRED' in denied['msgs'][0]
        assert snapshot() == committed and manifest_path.read_bytes() == manifest_before
        cases.append('Compiled restore refuses a pre-signalled event and retains the exact backup')
        assert run_with_power(remove_with_power, revoked=False)['ok'] and snapshot() == original
        cases.append('Compiled install and restore accept an unsignalled SYNCHRONIZE-only event')

    def revoke_during_install(force_timeout=False):
        import _winapi

        # The proxy is the first deployment item. Extend the inert source so
        # its post-replace hash provides an observation window, not a sleep delay.
        source = legacy / 'OptiScaler.dll'
        source_bytes = source.read_bytes()
        proxy = game / 'dxgi.dll'
        proxy.write_bytes(b'fixture-original-proxy')
        before = snapshot()
        large_size = 128 * 1024 * 1024
        with source.open('r+b') as file:
            file.truncate(large_size)
        event_name = None
        if args.native_launch_inflight:
            import uuid
            event_name = 'Local\\YmccOptiFixture-' + uuid.uuid4().hex
        event = _winapi.CreateEventW(0, True, False, event_name)
        child = None
        proc = None
        close_job = None
        threads_suspended = 0
        try:
            command = [str(helper), 'optiscaler', *install_with_power]
            startup = None
            if event_name:
                command = [str(args.native_launch_fixture), event_name, str(helper), subprocess.list2cmdline(command)]
            else:
                parent = _winapi.GetCurrentProcess()
                child = _winapi.DuplicateHandle(parent, event, parent, 0x00100000, True, 0)
                startup = subprocess.STARTUPINFO(lpAttributeList={'handle_list': [child]})
                command.append('--ymcc-power-event=' + str(child))
            proc = subprocess.Popen(command, env=env, cwd=root, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                    creationflags=subprocess.CREATE_NO_WINDOW, startupinfo=startup, close_fds=True)
            if force_timeout or native_finish:
                assign, freeze, terminate, close_job, job = owned_windows_job()
                assign(int(proc._handle))
            deadline = time.monotonic() + 20
            while proxy.stat().st_size != large_size and proc.poll() is None and time.monotonic() < deadline:
                time.sleep(0.001)
            assert proxy.stat().st_size == large_size and proc.poll() is None, 'deployment boundary not observed'
            if force_timeout:
                threads_suspended = freeze(proc.pid)
            pending = list(roaming.glob('**/*.pending/manifest.pending.json'))
            assert len(pending) == 1, pending
            pending_bytes = pending[0].read_bytes()
            manifest = json.loads(pending_bytes)
            original_proxy = next(item for item in manifest['items'] if item['rel'].lower() == 'dxgi.dll')
            assert manifest['prepared'] is True and original_proxy['touched'] is True
            assert hashlib.sha256((pending[0].parent / 'files' / original_proxy['backup']).read_bytes()).hexdigest() == original_proxy['original_sha256']
            signalled = time.monotonic()
            if native_finish:
                native_finish(job, int(proc._handle), event)
            else:
                _winapi.SetEvent(event)
                if force_timeout:
                    assert _winapi.WaitForSingleObject(int(proc._handle), 3000) == 258
                    terminate()
            if force_timeout:
                stdout, stderr = proc.communicate(timeout=3)
                assert proc.returncode == 1223, (proc.returncode, stdout, stderr)
                assert pending[0].read_bytes() == pending_bytes and proxy.stat().st_size == large_size
                assert (pending[0].parent / 'files' / original_proxy['backup']).read_bytes() == before['dxgi.dll']
            else:
                stdout, stderr = proc.communicate(timeout=3)
                assert proc.returncode == 7, (proc.returncode, stdout, stderr)
                result = json.loads(stdout)
                assert not result['ok'] and 'OPT_POWER_RETIRED' in result['msgs'][0], result
            elapsed_ms = round((time.monotonic() - signalled) * 1000, 2)
            if force_timeout:
                assert run_with_power(remove_with_power, revoked=False)['ok']
            assert snapshot() == before and not pending[0].exists()
            receipt = {'bytesObservedDeployedBeforeSignal': large_size,
                       'originalBackupSha256': original_proxy['original_sha256'],
                       'signalToExitMs': elapsed_ms, 'budgetMs': 3000,
                       'exitCode': proc.returncode, 'gameSnapshotRestored': True,
                       'jobTerminated': force_timeout, 'threadsSuspended': threads_suspended,
                       'productionNativeFinalizer': native_finish is not None or bool(event_name),
                       'productionNativeLauncher': bool(event_name),
                       'pendingManifestPreservedOnKill': force_timeout,
                       'pendingManifestCleared': True}
        finally:
            if proc is not None and proc.poll() is None:
                proc.kill()
                proc.communicate(timeout=10)
            if child is not None:
                _winapi.CloseHandle(child)
            if close_job is not None:
                close_job()
            _winapi.CloseHandle(event)
            source.write_bytes(source_bytes)
        proxy.unlink()
        return receipt

    if args.native_launch_inflight:
        images = {str(p): hashlib.sha256(p.read_bytes()).hexdigest() for p in (helper, args.native_launch_fixture)}
        inflight = revoke_during_install()
        assert all(hashlib.sha256(Path(p).read_bytes()).hexdigest() == digest for p, digest in images.items())
        result = {'pass': True, 'inflightRevocation': inflight, 'imageSha256': images,
                  'scope': 'Production Native process launcher and Job finalizer; owned test event and synthetic files; no WebView or IPC admission'}
        (root / 'RESULT.json').write_text(json.dumps(result, indent=2), encoding='utf-8')
        print(json.dumps(result, indent=2))
        raise SystemExit(0)
    inflight = revoke_during_install()
    cases.append('Compiled helper rolls back after revocation observed after a real game-file replacement')
    if args.job_timeout:
        forced_timeout = revoke_during_install(force_timeout=True)
        cases.append('Compiled helper journal supports explicit recovery after owned Job forced termination')

analysis = run(['analyze', str(game)], 0)
assert analysis['ok'] and analysis['anti_cheat'] and analysis['scan_complete']
assert Path(analysis['source']).resolve().is_relative_to(root)
cases.append('Compiled analysis uses isolated fixture cache and retains anti-cheat finding')
for backend in ('fsr', 'xess'):
    denied = run(['install', str(game), '--backend', backend], 7)
    assert denied['requires_anti_cheat_confirmation'] and snapshot() == original
    cases.append(backend + ': default denial never changes game files')
    dry = run(['install', str(game), '--backend', backend, '--acknowledge-anticheat-risk', '--dry-run'], 0)
    assert dry['ok'] and snapshot() == original
    cases.append(backend + ': acknowledged dry-run never writes')
    installed = run(['install', str(game), '--backend', backend, '--acknowledge-anticheat-risk'], 0)
    assert installed['ok'] and installed['anti_cheat']
    assert all((game / rel).read_bytes() == content for rel, content in original.items())
    assert not (game / 'steam_appid.txt').exists()
    assert (game / 'OptiScaler.ini').exists()
    assert installed['version'] == '0.9.5-pre4'
    upscaler = 'amd_fidelityfx_upscaler_dx12.dll'
    assert (game / upscaler).read_bytes() == (legacy / upscaler).read_bytes()
    manifest = json.loads((Path(installed['backup']) / 'manifest.json').read_text(encoding='utf-8'))
    assert manifest['anti_cheat_risk_acknowledged']
    cases.append(backend + ': acknowledged deployment does not alter executable/anti-cheat or create AppID')
    assert run(['uninstall', str(game)], 0)['ok'] and snapshot() == original
    cases.append(backend + ': restore returns fixture files byte-for-byte')
assert not (game / 'steam_appid.txt').exists()
stable = util.package(cache, '0.9.5')
stable_ini = stable / 'OptiScaler.ini'
stable_ini.write_text(stable_ini.read_text(encoding='utf-8') + '\n[FSR]\nFsr4EnableWatermark=true\n', encoding='utf-8')
upscaler = 'amd_fidelityfx_upscaler_dx12.dll'
util.dll(stable / upscaler, b'same-name-nonofficial-x64-pe')
rejected = run(['analyze', str(game)], 0)
assert rejected['version'] == '0.9.5-pre4'
assert any('官方 FSR 4.1.2' in warning for warning in rejected['warnings'])
assert snapshot() == original
cases.append('A same-named nonofficial stable DX12 SR is ignored before installation')
if args.official_dx12_sr:
    shutil.copyfile(args.official_dx12_sr, stable / upscaler)
    assert run(['analyze', str(game)], 0)['version'] == '0.9.5'
    for backend in ('fsr', 'xess'):
        installed = run(['install', str(game), '--backend', backend, '--acknowledge-anticheat-risk'], 0)
        assert installed['ok'] and installed['version'] == '0.9.5'
        assert (game / upscaler).read_bytes() == (stable / upscaler).read_bytes()
        ini = configparser.ConfigParser()
        ini.read(game / 'OptiScaler.ini', encoding='utf-8')
        assert ini['FSR']['Fsr4ForceEnableInt8'] == 'auto'
        assert ini['UpscaleRatio']['UpscaleRatioOverrideEnabled'] == 'false'
        assert ini['FSR']['Fsr4EnableWatermark'] == ('false' if backend == 'fsr' else 'true')
        assert run(['uninstall', str(game)], 0)['ok'] and snapshot() == original
        cases.append(backend + ': stable 0.9.5 uses the bundled SDK and restores the fixture byte-for-byte')
# OPT stores an Unreal/Cyberpunk card under its root, not the nested EXE directory.
card_root = root / 'Nested Example'
game = card_root / 'Binaries' / 'Win64'
game.mkdir(parents=True)
exe = game / 'Launch.exe'
exe.write_bytes(b'fixture-exe')
proxy = game / 'dxgi.dll'
proxy.write_bytes(b'fixture-game-original')
original = snapshot()
catalog = roaming / 'OptiscalerClient' / 'games.json'
catalog.write_text(json.dumps([{'InstallPath': str(card_root), 'ExecutablePath': str(exe), 'AppId': 'Manual_fixture'}]), encoding='utf-8')
normalized = card_root.as_posix().lower()
slug = '_'.join(re.sub(r'[^\w-]', '_', s) for s in normalized.split('/')[-2:]) + '_' + hashlib.sha256(normalized.encode()).hexdigest()[:8]
slot = catalog.parent / 'Backups' / slug
install = ['install', str(game), '--backend', 'fsr', '--game-exe', str(exe)]
remove = ['uninstall', str(game), '--game-exe', str(exe)]
installed = run(install, 0)
assert Path(installed['backup']) == slot and len(list(slot.parent.iterdir())) == 1
manifest_file = slot / 'manifest.json'
manifest = json.loads(manifest_file.read_text('utf-8'))
assert manifest['ManifestVersion'] == 2 and manifest['OperationStatus'] == 'committed'
assert Path(manifest['InstalledGameDirectory']) == game
assert set(manifest['InstalledFiles']) == {x['RelativePath'] for x in manifest['FilesCreated'] + manifest['FilesOverwritten']}
rec, = manifest['FilesOverwritten']
assert rec['RelativePath'] == 'dxgi.dll'
assert (slot / 'files' / rec['BackupRelativePath']).read_bytes() == original['dxgi.dll']
assert rec['PostInstallSha256'] == hashlib.sha256(proxy.read_bytes()).hexdigest()
assert rec['PreInstallSha256'] == hashlib.sha256(original['dxgi.dll']).hexdigest()
assert run(install, 7)['ok'] is False
cases.append('Nested executable uses the client card install-root key and a single committed v2 backup')
proxy.write_bytes(b'post-install-conflict')
modified = snapshot()
assert run(remove, 7)['ok'] is False and snapshot() == modified and manifest_file.exists()
proxy.unlink()  # manually deleting deployed files must not discard the original
(game / 'OptiScaler.ini').unlink()
assert run(remove, 0)['via'] == 'optiscalerclient' and snapshot() == original and not slot.exists()
cases.append('Conflicting binary is preserved; missing deployed files still restore original and retire slot')

# Exercise the opposite direction with a client-shaped ledger and its native file layout.
slot.mkdir()
(slot / 'files').mkdir()
(slot / 'files' / 'dxgi.dll').write_bytes(original['dxgi.dll'])
proxy.write_bytes(b'official-client-installed-proxy')
(game / 'OptiScaler.ini').write_bytes(b'official-client-config')
rec['BackupRelativePath'] = 'dxgi.dll'
rec['PostInstallSha256'] = hashlib.sha256(proxy.read_bytes()).hexdigest().upper()
manifest['InstalledFiles'] = ['dxgi.dll', 'OptiScaler.ini']
manifest['FilesCreated'] = [{'RelativePath': 'OptiScaler.ini', 'ExistedBefore': False}]
manifest['PreInstallKeyFiles'] = [r for r in manifest['PreInstallKeyFiles'] if r['RelativePath'] in manifest['InstalledFiles']]
manifest['InstalledDirectories'] = []
manifest.pop('YmccBackend')
manifest_file.write_text(json.dumps(manifest), encoding='utf-8-sig')
assert run(remove, 0)['ok'] and snapshot() == original and not slot.exists()
assert run(install, 0)['ok'] and run(remove, 0)['ok'] and snapshot() == original
cases.append('OPT client ledger restores byte-for-byte in YMCC, then reinstall and restore succeeds')

assert run(install, 0)['ok']
unknown = slot / 'files' / 'unrecognized-original.dat'
unknown.write_bytes(b'keep-unknown-for-recovery')
assert run(remove, 0)['warnings'] and snapshot() == original and unknown.exists()
unknown.unlink()
assert run(remove, 0)['ok'] and not slot.exists()
cases.append('Unknown backup contents are retained; known originals can still be verified and restored')

(game / 'plugins').mkdir()
(game / 'plugins' / 'existing-mod.ini').write_bytes(b'keep-me')
with_plugins = snapshot()
assert not run(install, 7)['ok'] and snapshot() == with_plugins and not slot.exists()
cases.append('Pre-existing plugin content is protected from aggressive client uninstall')

report = {'suite': 'Compiled Opti helper fixture', 'passed': len(cases), 'cases': cases,
          'helper': str(helper), 'fixtures': str(root),
          'inflightRevocation': inflight,
          'forcedJobTimeout': forced_timeout,
          'stableRuntime': 'tested with official bytes' if args.official_dx12_sr else 'NOT_RUN (official DLL not supplied)',
          'scope': 'Child APPDATA/LOCALAPPDATA isolated; inert fake DLL/EXE files; no game/client launch or anti-cheat bypass'}
(root.parent / 'helper-results.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps(report, ensure_ascii=True, indent=2))
