"""Build the actual sleep-consumer button decoder with strictly isolated Windows ports."""
import argparse, hashlib, json, os, runpy, subprocess
from pathlib import Path

root = Path(__file__).resolve().parents[1]
options = argparse.ArgumentParser()
options.add_argument('--output-dir', required=True)
args = options.parse_args()
scoping = runpy.run_path(str(root / 'tools/fixtures/sleep_residency/output_scope.py'))
out = scoping['reserve_output'](options, scoping['project_workspace'](root), args.output_dir)
inputs = ['native/main.cpp', 'tools/sleep_button_policy_readback_selftest.cpp',
          'tools/sleep_button_policy_readback_selftest.py', 'tools/fixtures/sleep_residency/output_scope.py',
          'tools/fixtures/legion_motion_consumer/extract_main.mjs', 'tools/lib/hc_controller_motion_fixture.mjs',
          'tools/fixtures/hc_reviewed_calibration/toolchain.mjs']
sha = lambda data: hashlib.sha256(data).hexdigest()
pins = {name: sha((root / name).read_bytes()) for name in inputs}
js = r'''import fs from 'node:fs';import crypto from 'node:crypto';import {extract} from './tools/fixtures/legion_motion_consumer/extract_main.mjs';
const raw=fs.readFileSync('native/main.cpp');const source=raw.toString('utf8');const kind=source.match(/^enum class SgSleepMode[^\r\n]*;$/m);if(!kind)throw Error('sleep mode declaration not found');
process.stdout.write(JSON.stringify({native:crypto.createHash('sha256').update(raw).digest('hex'),kind:kind[0],body:extract(source,'sgPowerButtonSleepMode').code}));'''
parts = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', js], cwd=root))
assert parts['native'] == pins['native/main.cpp']
probe = 'sleep_button_policy_readback_selftest.cpp'
raw_body = (parts['kind']+'\n'+parts['body'].replace('\r\n','\n')+'\n').encode()
(out / 'actual_button_reader.inc').write_bytes(raw_body)
(out / probe).write_bytes((root / 'tools' / probe).read_bytes())
vc = r'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat'
pre = subprocess.check_output(['node','--input-type=module','-e',
    'import {calibrationToolchainPreamble} from "./tools/fixtures/hc_reviewed_calibration/toolchain.mjs";process.stdout.write(calibrationToolchainPreamble(process.argv[1]));',vc],cwd=root).decode('ascii')
bat = out / 'compile.cmd'
bat.write_bytes((pre+f'cl /nologo /W4 /WX /EHsc /std:c++20 /utf-8 /MT "{probe}" /Fe"selftest.exe"\r\nexit /b %errorlevel%\r\n').encode('ascii'))
built = subprocess.run([os.environ.get('COMSPEC','cmd.exe'),'/d','/c',str(bat)],cwd=out,stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
(out/'compile.log').write_bytes(built.stdout)
receipt = {'status':'failed','compileExit':built.returncode,'runExit':None,'sourceInputs':pins,'extractionSha256':sha(raw_body),'realWindowsPowerCalls':0}
if built.returncode == 0:
    run = subprocess.run([out/'selftest.exe'],cwd=out,capture_output=True)
    (out/'stdout.log').write_bytes(run.stdout);(out/'stderr.log').write_bytes(run.stderr)
    receipt.update(runExit=run.returncode,error=run.stderr.decode('utf-8','replace'))
    if run.returncode == 0:
        report=json.loads(run.stdout);assert report['status']=='passed' and report['cases']==15 and report['realWindowsPowerCalls']==0
        receipt.update(status='passed',assertions=report)
receipt['sourceStable']=all(sha((root / name).read_bytes())==before for name,before in pins.items())
assert receipt['sourceStable']
(out/'receipt.json').write_text(json.dumps(receipt,indent=2)+'\n',encoding='utf-8')
print(json.dumps(receipt,indent=2))
raise SystemExit(receipt['status']!='passed')
