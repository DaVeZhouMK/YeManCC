"""Compile the actual sleep device-change producers; replace diagnostic ports only."""
import argparse
import json
from pathlib import Path
import runpy
import subprocess
import sys

# This script can be invoked without -B. Do not create a mainline __pycache__.
sys.dont_write_bytecode = True
_log_helpers = runpy.run_path(str(Path(__file__).resolve().with_name("log_frequency_selftest.py")))
ROOT, extract = _log_helpers["ROOT"], _log_helpers["extract"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output-dir', help='Keep logs and extracted source in a fresh workspace directory; defaults to cleaned scratch')
    args = parser.parse_args()
    workspace = (ROOT.parents[2] if (ROOT.parent.name.lower(), ROOT.parents[1].name.lower()) ==
                 ('yemancc-source', 'mainline') else ROOT)
    scope = runpy.run_path(str(ROOT / 'tools/fixtures/sleep_residency/output_scope.py'))
    if args.output_dir is None:
        return scope['run_ephemeral'](parser, workspace, args, Path(__file__).resolve(), 'sleep-device-change-')
    work = scope['reserve_output'](parser, workspace, args.output_dir)
    source_path = ROOT / 'native/main.cpp'
    source = source_path.read_text(encoding='utf-8-sig')
    selectors = ('static void sgRecordFact(const char* event, const json& details) {',
                 'static void sgRecordDeviceChange(unsigned long long code, bool userStandby,')
    bound = [extract(source, selector) for selector in selectors]
    tools = json.loads((ROOT / 'tools/ymcc_sim/global/decky-update-recovery/native-launch-noio/native-tools.json')
                       .read_text(encoding='utf-8-sig'))['native']
    (work / 'sleep-device-change-extracted.h').write_text('\n'.join(bound) + '\n', encoding='utf-8')
    exe = work / 'sleep-device-change.exe'
    obj = work / 'sleep-device-change.obj'
    subprocess.run([tools['compiler'], '/nologo', '/std:c++20', '/utf-8', '/EHsc', '/W4', '/WX', '/O2', '/MT',
                    *('/I' + d for d in tools['include']), '/I' + str(work), '/I' + str(ROOT / 'native'),
                    '/I' + str(ROOT / 'deps/json'), str(ROOT / 'tools/fixtures/log_sleep_device_change.cpp'),
                    '/Fo' + str(obj), '/Fe' + str(exe), '/link', *('/LIBPATH:' + d for d in tools['lib'])],
                   cwd=work, check=True, timeout=90)
    subprocess.run([str(exe), str(work / 'sleep-facts.log')], cwd=work, check=True, timeout=20)
    current = source_path.read_text(encoding='utf-8-sig')
    if [extract(current, selector) for selector in selectors] != bound:
        raise RuntimeError('Sleep device-change source changed during the test')
    artifacts = scope['retire_native_wake_build'](parser, workspace, work, stem='sleep-device-change')
    print('SLEEP_DEVICE_CHANGE_BUILD_ARTIFACTS: ' + json.dumps(artifacts))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
