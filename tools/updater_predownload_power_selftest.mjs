import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { build } from 'esbuild';

const root = fs.realpathSync(path.resolve(import.meta.dirname, '..'));
const workspace = path.resolve(root, '..', '..', '..');
const temp = fs.realpathSync(path.join(workspace, 'Temp'));
const relative = path.relative(workspace, temp);
assert(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), 'Fixture Temp must be inside the workspace');
for (const key of ['TMP', 'TEMP', 'TMPDIR', 'ESBUILD_TEMP_DIR']) process.env[key] = temp;

const args = process.argv.slice(2);
const selection = args[0];
assert(args.length === 0 || (args.length === 1 && ['--target-only', '--install-interlock-only'].includes(selection)), 'Use --target-only or --install-interlock-only');
const groups = selection === '--install-interlock-only' ? [
  ['updater_install_interlock_selftest', null],
] : selection === '--target-only' ? [
  ['updater_successor_selftest', 'UPDATER_SUCCESSOR_SELFTEST_OK'],
] : [
  ['updater_predownload_selftest', 'UPDATER_PREDOWNLOAD_SELFTEST_OK'],
  ['updater_predownload_integration_selftest', 'UPDATER_PREDOWNLOAD_INTEGRATION_SELFTEST_OK'],
];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
for (const [name, marker] of groups) {
  const result = await build({ absWorkingDir: root, entryPoints: [`tools/${name}.ts`], bundle: true,
    format: 'esm', platform: 'node', alias: { '@': './src' }, write: false });
  assert.equal(result.outputFiles.length, 1);
  const bundle = result.outputFiles[0].contents;
  const run = spawnSync(process.execPath, ['--input-type=module', '-'], { cwd: root, input: bundle,
    encoding: 'utf8', windowsHide: true, timeout: 30_000, maxBuffer: 4 * 1024 * 1024 });
  process.stdout.write(run.stdout ?? '');
  process.stderr.write(run.stderr ?? '');
  if (run.error) throw run.error;
  assert.equal(run.status, 0, `${name}: ${run.signal ?? `exit ${run.status}`}`);
  const lines = run.stdout.split(/\r?\n/).filter(Boolean);
  const checks = lines.filter(line => line.startsWith('PASS ')).length;
  let terminalChecks;
  if (marker) {
    const completion = lines.at(-1)?.match(/^([A-Z_]+) checks=([1-9]\d*) \(/);
    assert.equal(completion?.[1], marker, `${name}: missing completion marker`);
    terminalChecks = Number(completion[2]);
  } else {
    const completion = JSON.parse(lines.at(-1) ?? 'null');
    assert(completion?.status === 'PASS' && completion.actualInstallation === false, `${name}: missing simulated-install completion report`);
    terminalChecks = completion.checks;
  }
  assert(checks > 0, `${name}: no assertions passed`);
  assert.equal(checks, terminalChecks, `${name}: incomplete PASS output`);
  console.log(JSON.stringify({ name, checks, bundleSha256: hash(bundle), evidenceFilesWritten: 0 }));
}
