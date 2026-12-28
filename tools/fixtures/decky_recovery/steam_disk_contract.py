"""Read-only qualification of a supplied Steam DLL pair. Does not load either module."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys


def captured(suite, out, leaf, command, *, env=None, timeout=75, allowed=(0,)):
    log = out / leaf
    code = suite['run_child'](command, env, timeout, log, cwd=out)
    if code not in allowed:
        raise subprocess.CalledProcessError(code, command)
    with log.open('rb') as stream:
        data = stream.read(suite['STEP_LOG_LIMIT'] + 1)
    if len(data) > suite['STEP_LOG_LIMIT']:
        raise ValueError('oversized disk-contract log')
    return code, data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('steam', type=Path, help='Workspace Steam DLL directory')
    args = parser.parse_args()
    import runpy
    suite = runpy.run_path(str(Path(__file__).resolve().parents[2]/'decky_recovery_suite.py'))
    work = suite['workspace_input'](Path(os.environ['TEMP']), 'TEMP')
    if not work.is_relative_to(suite['TESTING']/'Evidence') or not work.is_dir():
        raise ValueError('requires a suite evidence directory')
    files = suite['steam_modules'](args.steam)
    out = work / 'disk-contract'
    out.mkdir()
    vswhere = Path(os.environ['ProgramFiles(x86)']) / 'Microsoft Visual Studio/Installer/vswhere.exe'
    _, discovery = captured(suite, out, 'discovery.log', [vswhere, '-latest', '-products', '*', '-requires',
        'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath', '-utf8'],
        timeout=10)
    installation = discovery.decode('utf-8-sig').strip()
    compiler = Path(installation) / 'VC/Auxiliary/Build/vcvars64.bat'
    if not installation or not compiler.is_file():
        raise ValueError('missing Visual Studio x64 toolchain')
    env = dict(os.environ, DECKY_VC_SETUP=str(compiler), DECKY_CHECK_CPP=str(Path(__file__).resolve().with_suffix('.cpp')))
    (out/'build.cmd').write_text(
        '@echo off\ncall "%DECKY_VC_SETUP%"\nif errorlevel 1 exit /b 2\n'
        'cl.exe /nologo /std:c++20 /EHsc /utf-8 /W4 /O2 /MT "%DECKY_CHECK_CPP%" /Fe:check.exe\n',
        encoding='ascii')
    captured(suite, out, 'build.log', [os.environ['ComSpec'], '/d', '/v:off', '/c', 'build.cmd'], env=env)
    code, output = captured(suite, out, 'read.log', [out/'check.exe', *files], allowed=(0, 1))
    # Fail closed on additional diagnostic lines in the merged output.
    modules = {}
    for line, name, path in zip(output.decode('ascii').splitlines(), ('client', 'ui'), files, strict=True):
        label, sha, reason, contract, publisher, accepted, cached, micros = line.split()
        if name != label or sha != suite['digest'](path) or cached != '1' or accepted not in ('0', '1') or not micros.isdecimal():
            raise ValueError('module changed or cold result was not reused')
        modules[name] = dict(sha256=sha, reason=reason, contract=contract, publisher=publisher,
                             accepted=accepted == '1', cached=True, elapsedUs=int(micros))
    ready = all(m['accepted'] for m in modules.values())
    if (code == 0) != ready:
        raise ValueError('inconsistent disk verdict')
    print(json.dumps(dict(modules=modules, diskReady=ready, realSteamRecoveryVerified=False)))
    return code


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        print(error, file=sys.stderr)
        sys.exit(2)
