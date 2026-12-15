import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { calibrationToolchainPreamble } from './fixtures/hc_reviewed_calibration/toolchain.mjs';

const root = path.resolve(import.meta.dirname, '..');
const base = path.resolve(root, '../../../Testing/YMCC/Evidence/SleepCoordinatorResume-20261210');
const name = process.argv[2];
assert(/^RadialOutputPower-(confirmed-before|final|cache-write|deferred-frame|level-receipt)$/.test(name ?? ''));
const out = path.join(base, name);
assert(!/["%&|<>^\r\n]/.test(out + root));
fs.mkdirSync(out);
const owner = path.join(root, 'native/radial_overlay.h');
const sha = value => createHash('sha256').update(value).digest('hex');
const fullSource = fs.readFileSync(owner);
const matches = [...fullSource.toString('utf8').matchAll(/^ bool owns\(.*\r?\n bool permitted\(.*\r?\n bool send\([\s\S]*?(?=^ void feedbackOpen\()/gm)];
assert.equal(matches.length, 1);
const slice = matches[0][0];
const updates = [...fullSource.toString('utf8').matchAll(/^ bool update\([\s\S]*?(?=^ bool renew\()/gm)];
assert.equal(updates.length, 1);
const update = updates[0][0];
fs.writeFileSync(path.join(out, 'actual-radial-send.inc'), slice);
fs.writeFileSync(path.join(out, 'actual-radial-update.inc'), update);
const mainSource = path.join(root, 'native/main.cpp');
const mainBefore = fs.readFileSync(mainSource);
const levelMatches = [...mainBefore.toString('utf8').matchAll(/^static json radialSystemLevelForPower\(.*?^}/gms)];
assert.equal(levelMatches.length, 1);
const level = levelMatches[0][0];
fs.writeFileSync(path.join(out, 'actual-radial-level.inc'), level);
const source = path.join(root, 'tools/radial_output_power_selftest.cpp');
const exe = path.join(out, 'fixture.exe'), cmd = path.join(out, 'build.cmd');
fs.writeFileSync(cmd, calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat') +
  `cl /nologo /EHsc /std:c++20 /utf-8 /W4 /WX /MT /I"${out}" /I"${path.join(root, 'deps/json')}" "${source}" /Fo:"${path.join(out, 'fixture.obj')}" /Fe:"${exe}" /sourceDependencies "${path.join(out, 'dependencies.json')}"\r\nexit /b %errorlevel%\r\n`);
function run(tool, args, log, timeout) {
  const child = spawnSync(tool, args, { cwd: out, encoding: 'utf8', windowsHide: true, timeout });
  fs.writeFileSync(path.join(out, log), (child.stdout || '') + (child.stderr || ''));
  if (child.error) throw child.error;
  return child;
}
const build = run(process.env.ComSpec || 'cmd.exe', ['/d', '/c', cmd], 'compile.log', 90000);
assert.equal(build.status, 0, build.stdout + build.stderr);
const native = run(exe, [], 'run.log', 10000);
assert(sha(fs.readFileSync(owner)) === sha(fullSource), 'Native source changed during the test');
assert.equal(sha(fs.readFileSync(mainSource)), sha(mainBefore), 'radial level owner changed during the test');
const retiredBuildFiles = [];
if (name === 'RadialOutputPower-level-receipt') {
  assert.equal(fs.realpathSync(out).toLowerCase(), out.toLowerCase());
  for (const leaf of ['fixture.exe', 'fixture.obj']) {
    const file = path.join(out, leaf);
    const stat = fs.lstatSync(file);
    assert(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1);
    retiredBuildFiles.push({ leaf, bytes: stat.size, sha256: sha(fs.readFileSync(file)) });
    fs.unlinkSync(file);
  }
}
fs.writeFileSync(path.join(out, 'receipt.json'), JSON.stringify({ buildExit: build.status, runExit: native.status,
  levelOwner: { path: mainSource, sha256: sha(mainBefore), sliceSha256: sha(level) }, retiredBuildFiles,
  source: { path: owner, sha256: sha(fullSource), sliceSha256: sha(slice), updateSha256: sha(update) }, fixtureSha256: sha(fs.readFileSync(source)),
  scope: 'actual Overlay output and radialSystemLevelForPower with inert renderer, device operations and injectable power state' }, null, 2));
process.stdout.write(native.stdout); process.exitCode = native.status;
