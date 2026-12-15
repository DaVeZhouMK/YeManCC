import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  calibrationFixtureChildEnvironment,
  makeFreshCalibrationFixtureOutput,
  reclaimCalibrationFixtureScratch,
} from './fixtures/hc_reviewed_calibration/toolchain.mjs';

const args = process.argv.slice(2);
assert(args.length === 1, 'Usage: node tools/undervolt_runtime_selftest.mjs <output directory>|--receipt-only');
const receiptOnly = args[0] === '--receipt-only';
assert(receiptOnly || !args[0].startsWith('--'), 'Unknown undervolt runtime option');
const root = path.resolve(import.meta.dirname, '..');
const workspace = path.resolve(root, '../../..');
const out = receiptOnly
  ? makeFreshCalibrationFixtureOutput(workspace, path.join(workspace, 'Temp', 'lc-' + randomBytes(6).toString('hex')))
  : path.resolve(args[0]);
if (!receiptOnly) fs.mkdirSync(out, { recursive: true });
const save = (name, contents) => {
  if (!receiptOnly) fs.writeFileSync(path.join(out, name), contents, { flag: 'wx' });
};
try {
  const exe = path.join(out, 'uv-native.exe');
  const bat = path.join(out, 'compile-native.cmd');
  fs.writeFileSync(bat, `@echo off\r\ncall "C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Auxiliary\\Build\\vcvars64.bat" >nul\r\nif errorlevel 1 exit /b 1\r\ncl /nologo /std:c++20 /utf-8 /EHsc /MT /O2 "${root}/tools/fixtures/undervolt_trial/native.cpp" /I"${root}/native" /I"${root}/deps/json" /I"C:/Program Files (x86)/Windows Kits/10/Include/10.0.26100.0/um" /I"C:/Program Files (x86)/Windows Kits/10/Include/10.0.26100.0/shared" /I"C:/Program Files (x86)/Windows Kits/10/Include/10.0.26100.0/ucrt" /Fo"${out}/uv-native.obj" /Fe:"${exe}" /link /LIBPATH:"C:/Program Files (x86)/Windows Kits/10/Lib/10.0.26100.0/um/x64" /LIBPATH:"C:/Program Files (x86)/Windows Kits/10/Lib/10.0.26100.0/ucrt/x64" user32.lib\r\n`, { flag: 'wx' });
  const run = (file, argv, timeout) => execFileSync(file, argv, {
    cwd: out, env: calibrationFixtureChildEnvironment(out), timeout, encoding: 'utf8', windowsHide: true,
  });
  let buildOutput;
  try {
    buildOutput = run('cmd.exe', ['/d', '/c', bat], 60000);
  } catch (error) {
    save('native-compile-failed.txt', String(error.stdout) + String(error.stderr));
    throw error;
  }
  save('native-compile.txt', buildOutput);
  const result = run(exe, [], 10000);
  save('native-cases.txt', result);
  console.log(result);
  console.log('Running real 30-second hidden-window timer with memory settings and no hardware writes.');
  const hidden = run(exe, ['--background'], 40000);
  save('native-background.txt', hidden);
  console.log(hidden);
} finally {
  if (receiptOnly) {
    const retired = reclaimCalibrationFixtureScratch(workspace, out);
    console.error(`YMCC_FIXTURE_CLEANUP_OK: ${retired.files} files, ${retired.bytes} bytes`);
  }
}
