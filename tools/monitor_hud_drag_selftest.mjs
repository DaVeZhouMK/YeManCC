// Actual pure native gestures and production TypeScript contract/model checks.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  calibrationFixtureChildEnvironment,
  calibrationToolchainPreamble,
  makeFreshCalibrationFixtureOutput,
  reclaimCalibrationFixtureScratch,
} from './fixtures/hc_reviewed_calibration/toolchain.mjs';

const args = process.argv.slice(2);
const receiptOnly = args.length === 1 && args[0] === '--receipt-only';
assert(args.length === 0 || receiptOnly, 'Usage: node tools/monitor_hud_drag_selftest.mjs [--receipt-only]');
assert(!receiptOnly || !process.env.YMCC_HUD_DRAG_OUT, '--receipt-only does not use YMCC_HUD_DRAG_OUT');
const root = path.resolve(import.meta.dirname, '..');
const workspace = path.resolve(root, '../../..');
const out = receiptOnly
  ? makeFreshCalibrationFixtureOutput(workspace, path.join(workspace, 'Temp', 'lc-' + randomBytes(6).toString('hex')))
  : path.resolve(root, process.env.YMCC_HUD_DRAG_OUT || '../../../Build/Tasks/YMCC-Monitor-Drag-20261019/unit');
if (!receiptOnly) fs.mkdirSync(out, { recursive: true });

let result;
let reclaimed;
try {
  const script = path.join(out, 'compile.cmd');
  const executable = path.join(out, 'gesture.exe');
  const batch = calibrationToolchainPreamble(
    'C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat',
    { boundInheritedPath: receiptOnly },
  ) + `cl /nologo /std:c++20 /EHsc /utf-8 /O2 /MT /I"${root}/native" /I"${root}/deps/json" "${root}/tools/monitor_hud_drag_selftest.cpp" /Fo"${out}/gesture.obj" /Fe"${executable}"\r\nexit /b %ERRORLEVEL%\r\n`;
  fs.writeFileSync(script, batch);
  const env = calibrationFixtureChildEnvironment(out);
  const run = (file, args, timeout) => spawnSync(file, args, {
    cwd: out, env, windowsHide: true, windowsVerbatimArguments: true, encoding: 'utf8', timeout,
  });
  const compile = run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `""${script}""`], 60000);
  const compileLog = (compile.stdout || '') + (compile.stderr || '');
  if (!receiptOnly) fs.writeFileSync(path.join(out, 'compile.log'), compileLog);
  if (compile.error) throw compile.error;
  assert.equal(compile.status, 0, compileLog);
  const execution = run(executable, [], 10000);
  if (!receiptOnly) fs.writeFileSync(path.join(out, 'NATIVE.json'), execution.stdout || '');
  if (execution.error) throw execution.error;
  assert.equal(execution.status, 0, (execution.stdout || '') + (execution.stderr || ''));
  const native = JSON.parse(execution.stdout);

  const { build } = createRequire(path.join(root, 'package.json'))('esbuild');
  const built = await build({
    stdin: {
      contents: "export * from './src/bridge/monitorHudDrag';export * from './src/bridge/monitorHudModel';",
      resolveDir: root,
      loader: 'ts',
    },
    bundle: true, write: false, platform: 'node', format: 'esm',
  });
  const moduleFile = path.join(out, 'unit.mjs');
  fs.writeFileSync(moduleFile, built.outputFiles[0].text);
  const m = await import(pathToFileURL(moduleFile));
  let checks = 0;
  const check = (name, fn) => {
    try { fn(); } catch (error) { throw new Error(name, { cause: error }); }
    ++checks;
  };
  check('default drag enabled, legacy corner retained without fabricating coordinates',()=>{const p=m.normalizeMonitorOutput();assert.equal(p.ymcc.dragLocked,false);assert.equal(p.ymcc.dragRevision,0);assert.equal(p.ymcc.dragX,undefined);});
  check('placements survive settings normalization and image/preset edits',()=>{const ymcc={dragX:.23,dragY:.67,dragLocked:true,dragRevision:100,underlay:'custom',underlayImage:'data:image/png;base64,AAAA'};const p=m.normalizeMonitorOutput({ymcc});const q=m.normalizeMonitorOutput({...p,ymcc:{...p.ymcc,dataPreset:'detailed'}});for(const k of['dragX','dragY','dragLocked','dragRevision'])assert.equal(q.ymcc[k],ymcc[k]);});
  check('unknown and invalid placements are rejected',()=>{for(const p of[null,[],{dragLocked:false,dragRevision:-1},{dragLocked:false,dragRevision:1.5},{dragLocked:false,dragRevision:1,dragX:NaN,dragY:0},{dragLocked:false,dragRevision:1,dragX:0},{dragLocked:1,dragRevision:1},{dragLocked:false,dragRevision:1,dragX:1.01,dragY:0}])assert.equal(m.admitHudDragPlacement(p),null);});
  check('move does not resize or restart layout, but display diff notices it',()=>{const p=m.normalizeMonitorOutput().ymcc,q={...p,dragX:.2,dragY:.4,dragRevision:4};assert(m.sameHudLayoutAppearance(p,q));assert(!m.sameHudAppearance(p,q));assert(!m.sameHudDisplayInput(p,q));});
  result = { ok: true, nativeCases: native.cases.length, modelCases: checks };
  if (!receiptOnly) {
    fs.writeFileSync(path.join(out, 'RESULT.json'), JSON.stringify({ ...result, hardwareValidated: false }, null, 2));
  }
} finally {
  if (receiptOnly) {
    reclaimed = reclaimCalibrationFixtureScratch(workspace, out);
    console.error(`YMCC_FIXTURE_CLEANUP_OK: ${reclaimed.files} files, ${reclaimed.bytes} bytes`);
  }
}
console.log(JSON.stringify(receiptOnly ? { ...result, receiptOnly, reclaimed } : { ...result, out: out.replaceAll('\\', '/') }));
