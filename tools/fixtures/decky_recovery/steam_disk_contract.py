"""Read-only qualification of a supplied Steam DLL pair. Does not load either module."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys


def run(directory, command):
    return subprocess.run(command, cwd=directory, capture_output=True, timeout=75,
                          creationflags=subprocess.CREATE_NO_WINDOW)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('steam', type=Path, nargs='?', help='Steam directory (default: current user installation)')
    args = parser.parse_args()
    work = Path(os.environ['TEMP']).resolve()
    if not work.is_relative_to(Path('G:/YeManCC-Work/Testing/YMCC/Evidence')) or not work.is_dir():
        raise ValueError('requires a suite evidence directory')
    if args.steam is None:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r'Software\Valve\Steam') as key:
            folder, kind = winreg.QueryValueEx(key, 'SteamPath')
        if kind != winreg.REG_SZ or not Path(folder).is_absolute() or not (Path(folder)/'steam.exe').is_file():
            raise ValueError('cannot resolve installed Steam, supply --steam-dir')
        args.steam = Path(folder)
    files = [args.steam / name for name in ('steamclient64.dll', 'SteamUI.dll')]
    if not all(p.is_file() and 0 < p.stat().st_size <= 256*1024**2 for p in files):
        raise ValueError('missing or invalid Steam module pair')
    out = work / 'disk-contract'
    out.mkdir()
    vswhere = Path(os.environ['ProgramFiles(x86)']) / 'Microsoft Visual Studio/Installer/vswhere.exe'
    installation = subprocess.check_output([vswhere, '-latest', '-products', '*', '-requires',
        'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath', '-utf8'],
        timeout=10).decode('utf-8-sig').strip()
    compiler = Path(installation) / 'VC/Auxiliary/Build/vcvars64.bat'
    if not installation or not compiler.is_file():
        raise ValueError('missing Visual Studio x64 toolchain')
    env = dict(os.environ, DECKY_VC_SETUP=str(compiler), DECKY_CHECK_CPP=str(Path(__file__).resolve().with_suffix('.cpp')))
    (out/'build.cmd').write_text(
        '@echo off\ncall "%DECKY_VC_SETUP%"\nif errorlevel 1 exit /b 2\n'
        'cl.exe /nologo /std:c++20 /EHsc /utf-8 /W4 /O2 /MT "%DECKY_CHECK_CPP%" /Fe:check.exe\n',
        encoding='ascii')
    build = subprocess.run([os.environ['ComSpec'], '/d', '/v:off', '/c', 'build.cmd'],
        cwd=out, env=env, capture_output=True, timeout=75, creationflags=subprocess.CREATE_NO_WINDOW)
    (out/'build.log').write_bytes(build.stdout + build.stderr)
    build.check_returncode()
    checked = run(out, [out/'check.exe', *files])
    (out/'read.log').write_bytes(checked.stdout + checked.stderr)
    if checked.returncode not in (0, 1):
        raise ValueError('disk reader failed')
    modules = {}
    for line, name, path in zip(checked.stdout.decode('ascii').splitlines(), ('client', 'ui'), files, strict=True):
        label, sha, reason, contract, publisher, accepted, cached, micros = line.split()
        if name != label or sha != hashlib.sha256(path.read_bytes()).hexdigest() or cached != '1':
            raise ValueError('module changed or cold result was not reused')
        modules[name] = dict(sha256=sha, reason=reason, contract=contract, publisher=publisher,
                             accepted=accepted == '1', cached=True, elapsedUs=int(micros))
    ready = all(m['accepted'] for m in modules.values())
    if (checked.returncode == 0) != ready:
        raise ValueError('inconsistent disk verdict')
    print(json.dumps(dict(modules=modules, diskReady=ready, realSteamRecoveryVerified=False)))
    return checked.returncode


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        print(error, file=sys.stderr)
        sys.exit(2)
