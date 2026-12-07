"""Compile the actual sleep device-change producers; replace diagnostic ports only."""
import json
import pathlib
import subprocess
import tempfile

from log_frequency_selftest import ROOT, extract


def main():
    source = (ROOT / 'native/main.cpp').read_text(encoding='utf-8-sig')
    selectors = ('static void sgRecordFact(const char* event, const json& details) {',
                 'static void sgRecordDeviceChange(unsigned long long code, bool userStandby,')
    bound = [extract(source, selector) for selector in selectors]
    tools = json.loads((ROOT / 'tools/ymcc_sim/global/decky-update-recovery/native-launch-noio/native-tools.json')
                       .read_text(encoding='utf-8-sig'))['native']
    with tempfile.TemporaryDirectory(prefix='ymcc-sleep-tree-') as tmp:
        work = pathlib.Path(tmp)
        (work / 'sleep-device-change-extracted.h').write_text('\n'.join(bound) + '\n', encoding='utf-8')
        exe = work / 'sleep-device-change.exe'
        subprocess.run([tools['compiler'], '/nologo', '/std:c++20', '/utf-8', '/EHsc', '/W4', '/WX', '/O2', '/MT',
                        *('/I' + d for d in tools['include']), '/I' + tmp, '/I' + str(ROOT / 'native'),
                        '/I' + str(ROOT / 'deps/json'), str(ROOT / 'tools/fixtures/log_sleep_device_change.cpp'),
                        '/Fe' + str(exe), '/link', *('/LIBPATH:' + d for d in tools['lib'])],
                       cwd=work, check=True, timeout=90)
        subprocess.run([str(exe), str(work / 'sleep-facts.log')], cwd=work, check=True, timeout=20)
    current = (ROOT / 'native/main.cpp').read_text(encoding='utf-8-sig')
    if [extract(current, selector) for selector in selectors] != bound:
        raise RuntimeError('Sleep device-change source changed during the test')


if __name__ == '__main__':
    main()
