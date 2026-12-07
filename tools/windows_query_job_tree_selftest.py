"""Run the exact Win32 capture function on an owned fixture tree, never powercfg."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess

from log_frequency_selftest import ROOT, extract


def sha(data):
    return hashlib.sha256(data).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output-dir', type=Path, required=True, help='new fixture output directory')
    args = parser.parse_args()
    out = args.output_dir.resolve()
    out.mkdir(parents=True, exist_ok=False)
    main_path = ROOT / 'native/main.cpp'
    source = main_path.read_bytes()
    text = source.decode('utf-8-sig')
    start = text.index('static RunOut runCapture(')
    # Do not mistake the default empty std::function argument for the body.
    opening = text.index(') {', start) + 2
    raw = (text[start:opening] + extract(text[opening:], '{')).encode('utf-8')
    if raw not in source or b'timing->postWaitJob' not in raw:
        raise ValueError('missing expected production capture body')
    (out / 'capture.h').write_bytes(raw + b'\n')
    fixture = ROOT / 'tools/fixtures/windows_query_job_tree.cpp'
    (out / 'tree.cpp').write_bytes(fixture.read_bytes())
    recipe_path = ROOT / 'tools/ymcc_sim/global/decky-update-recovery/native-launch-noio/native-tools.json'
    recipe = json.loads(recipe_path.read_text(encoding='utf-8-sig'))['native']
    command = [recipe['compiler'], '/nologo', '/std:c++20', '/utf-8', '/EHsc', '/O2', '/MT', '/showIncludes',
               *[f'/I{directory}' for directory in recipe['include']], f'/I{ROOT / "native"}',
               f'/I{ROOT / "deps/json"}', 'tree.cpp', '/Fotree.obj', '/Fetree.exe', '/link',
               *[f'/LIBPATH:{directory}' for directory in recipe['lib']]]
    compiled = subprocess.run(command, cwd=out, capture_output=True, timeout=90)
    (out / 'compile.log').write_bytes(compiled.stdout + compiled.stderr)
    if compiled.returncode:
        return compiled.returncode
    exe = out / 'tree.exe'
    run = subprocess.run([str(exe)], cwd=out, capture_output=True, timeout=20)
    (out / 'result.json').write_bytes(run.stdout)
    (out / 'run.stderr').write_bytes(run.stderr)
    (out / 'binding.json').write_text(json.dumps(dict(source=str(main_path), sourceSha256=sha(source),
        functionSha256=sha(raw), fixtureSha256=sha((out / 'tree.cpp').read_bytes()), exeSha256=sha(exe.read_bytes()),
        compileCommand=command, exitCode=run.returncode), indent=2) + '\n', encoding='utf-8')
    print(run.stdout.decode('utf-8', errors='replace').strip())
    return run.returncode


if __name__ == '__main__':
    raise SystemExit(main())
