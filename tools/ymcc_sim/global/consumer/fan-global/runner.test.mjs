import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { auditFanTestResult, FAN_GLOBAL_TESTS, main, runFanGlobalRegressions } from './run.mjs';

test('fan CLI rejects repeated selectors and evidence arguments before execution', async () => {
  await assert.rejects(main(['--test', 'startup-self-heal', '--test', 'wake-progress']), /DUPLICATE_FAN_ARGUMENT:--test/);
  await assert.rejects(main(['--output', 'first.json', '--output', 'other.json']), /DUPLICATE_FAN_ARGUMENT:--output/);
});

test('fan transient CLI requires an explicit selection and forbids evidence paths', async t => {
  t.mock.method(fs, 'mkdtempSync', () => assert.fail('invalid CLI must not allocate scratch'));
  await assert.rejects(main(['--transient']), /FAN_TRANSIENT_REQUIRES_TEST_AND_NO_OUTPUT_PATHS/);
  await assert.rejects(main(['--transient', '--test', 'display-evidence', '--output', 'report.json']), /FAN_TRANSIENT_REQUIRES_TEST_AND_NO_OUTPUT_PATHS/);
  await assert.rejects(main(['--transient', '--test', 'display-evidence', '--evidence-root', 'run']), /FAN_TRANSIENT_REQUIRES_TEST_AND_NO_OUTPUT_PATHS/);
  await assert.rejects(main(['--transient', '--transient']), /DUPLICATE_FAN_ARGUMENT:--transient/);
});
const receiptFile = process.env.YMCC_FAN_GLOBAL_RESULT;
const unitRoot = process.env.YMCC_FAN_GLOBAL_UNIT_ROOT;
let loadedReceipt;
function originalReceipt() {
  assert(receiptFile, 'EXPLICIT_ORIGINAL_RESULT_REQUIRED');
  return loadedReceipt ??= JSON.parse(fs.readFileSync(receiptFile, 'utf8'));
}
function clone() {
  const original = originalReceipt().cases?.[0];
  assert(original, 'ORIGINAL_EXECUTED_CASE_REQUIRED');
  return structuredClone(original);
}
const directory = path.dirname(fileURLToPath(import.meta.url));

test('fan parent deadline refusal reports every unstarted case without tool setup', async t => {
  const root = path.resolve(directory, '../../../../../../../../Testing/YMCC/Workspace');
  const evidenceRoot = path.join(root, `fan-budget-${randomUUID()}`);
  const tests = ['lifecycle', 'wake-progress'];
  const key = 'YMCC_SIM_CASE_DEADLINE_EPOCH_MS';
  const prior = process.env[key];
  t.mock.method(fs, 'mkdirSync', () => {});
  const write = t.mock.method(fs, 'writeFileSync', () => {});
  try {
    for (const [value, reason] of [['1', 'FAN_PARENT_DEADLINE_EXHAUSTED'], ['bad', 'FAN_INVALID_INHERITED_DEADLINE']]) {
      process.env[key] = value;
      const result = await runFanGlobalRegressions({ evidenceRoot, tests });
      assert.deepEqual([result.status, result.failure, result.summary.executed], ['FAIL', reason, 0]);
      assert.deepEqual(result.notRunTests, tests);
      assert.deepEqual(result.cases, []);
      assert.equal(result.toolGraph, undefined);
      const [file, raw, options] = write.mock.calls.at(-1).arguments;
      assert.equal(file, path.join(evidenceRoot, 'fan-global-result.json'));
      assert.deepEqual(JSON.parse(raw), result);
      assert.deepEqual(options, { flag: 'wx' });
    }
    assert.equal(write.mock.callCount(), 2);
  } finally {
    if (prior === undefined) delete process.env[key]; else process.env[key] = prior;
  }
});

test('an existing fan result is refused before creating a run directory', async t => {
  const output = fileURLToPath(import.meta.url);
  const bytes = fs.readFileSync(output);
  const evidenceRoot = path.join(directory, `unused-${randomUUID()}`);
  t.mock.method(fs, 'mkdirSync', () => assert.fail('Must not create directories after an output collision'));
  await assert.rejects(runFanGlobalRegressions({ evidenceRoot, output, tests: ['lifecycle'] }), /FRESH_FAN_RESULT_REQUIRED/);
  assert.equal(fs.existsSync(evidenceRoot), false);
  assert.deepEqual(fs.readFileSync(output), bytes);
});

test('fan evidence root refuses a rival creation before any fixture write', async t => {
  const evidenceRoot = path.join(directory, `unused-${randomUUID()}`);
  t.mock.method(fs, 'mkdirSync', (file, options) => {
    if (file === path.dirname(evidenceRoot)) return;
    assert.equal(file, evidenceRoot);
    assert.equal(options, undefined, 'leaf creation must be exclusive');
    throw Object.assign(new Error('competing owner'), { code: 'EEXIST' });
  });
  const write = t.mock.method(fs, 'writeFileSync', () => assert.fail('must not write to rival evidence'));
  await assert.rejects(runFanGlobalRegressions({ evidenceRoot, tests: ['lifecycle'] }), /FRESH_EVIDENCE_ROOT_REQUIRED/);
  assert.equal(write.mock.callCount(), 0);
});

test('fan outputs reject out-of-workspace paths and non-directory ancestors before any writes', async t => {
  const evidenceRoot = path.join(directory, `unused-${randomUUID()}`);
  const outside = path.resolve(directory, '../../../../../../../../..', `fan-outside-${randomUUID()}`);
  const tests = ['display-evidence'];
  t.mock.method(fs, 'mkdirSync', () => assert.fail('invalid paths must not create directories'));
  t.mock.method(fs, 'writeFileSync', () => assert.fail('invalid paths must not write files'));
  await assert.rejects(runFanGlobalRegressions({ evidenceRoot: outside, tests }), /FAN_OUTPUT_OUTSIDE_WORKSPACE/);
  await assert.rejects(runFanGlobalRegressions({ evidenceRoot, output: outside, tests }), /FAN_OUTPUT_OUTSIDE_WORKSPACE/);
  const fileAsParent = path.join(fileURLToPath(import.meta.url), 'unused', 'result.json');
  await assert.rejects(runFanGlobalRegressions({ evidenceRoot, output: fileAsParent, tests }), /FAN_OUTPUT_PARENT_REDIRECTED_OR_NOT_DIRECTORY/);
});

test('fan case timeout cannot disable or exceed the execution cap', async () => {
  for (const timeoutMs of [0, -1, 0.5, NaN, Infinity, 1_800_001]) {
    await assert.rejects(runFanGlobalRegressions({ timeoutMs }), /FAN_CASE_TIMEOUT_OUT_OF_RANGE/);
  }
  for (const timeoutMs of [1, 60_000, 1_800_000]) {
    await assert.rejects(runFanGlobalRegressions({ timeoutMs }), /EXPLICIT_ABSOLUTE_FRESH_EVIDENCE_ROOT_REQUIRED/);
  }
});

test('registration ownership audit finds no direct duplicate of the original fan suites', {
  skip: process.env.YMCC_FAN_GLOBAL_AUDIT_OWNERS !== '1',
}, async t => {
  const repoRoot = path.resolve(directory, '../../../../..');
  const { getAdapters } = await import('../../adapters.mjs');
  const { getExtraAdapters } = await import('../../extra-adapters.mjs');
  const adapters = [...getAdapters(repoRoot), ...getExtraAdapters(repoRoot)];
  assert.equal(adapters.filter(adapter => adapter.id === 'fan.lifecycle-wake-display').length, 1);
  for (const { source } of FAN_GLOBAL_TESTS) {
    const directOwners = adapters.filter(adapter => adapter.path === source || adapter.args?.includes(source)).map(adapter => adapter.id);
    assert.deepEqual(directOwners, [], `unexpected direct execution owners for ${source}`);
  }
  t.diagnostic(`Reviewed ${adapters.length} registrations; no test producers were run by this audit.`);
});

test('all registered original tests executed actual bundled product logic', () => {
  const receipt = originalReceipt();
  assert.equal(receipt.status, 'PASS');
  assert.deepEqual(receipt.cases.map(row => row.id), FAN_GLOBAL_TESTS.map(row => row.id));
  assert.equal(receipt.summary.executed, FAN_GLOBAL_TESTS.length);
  assert.equal(receipt.summary.originalChecks, receipt.cases.reduce((sum, row) => sum + row.originalReport.checks, 0));
  for (const row of receipt.cases) {
    assert.deepEqual(auditFanTestResult(row), []);
    assert(row.bundleInputs.some(input => input.path === 'src/bridge/fanHost.ts' && input.hashCapturedFromActualLoad));
    assert.equal(row.runtimeBoundary.denied.length, 0);
    assert.equal(row.originalReport.hardwareCalls, 0);
  }
});
test('fan output manifest binds every original case artifact exactly once', () => {
  const { evidenceRoot } = originalReceipt();
  assert.equal(path.resolve(evidenceRoot), path.resolve(path.dirname(receiptFile), 'fan-global'));
  const { sourceHashes } = JSON.parse(fs.readFileSync(path.join(evidenceRoot, 'output-manifest.json'), 'utf8'));
  const names = ['boundary-configuration.json', 'bundle-inputs.json', 'bundle-metafile.json', 'case-result.json',
    'runtime-boundary.json', 'stderr.log', 'stdout.log', 'test.mjs'];
  const expected = FAN_GLOBAL_TESTS.flatMap(({ id }) => names.map(name => path.join(evidenceRoot, id, name)));
  assert.deepEqual(sourceHashes.map(row => row.path).sort(), expected.sort());
  for (const { path: file, sha256 } of sourceHashes) {
    assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'), sha256, file);
  }
});
test('a nonzero child exit cannot borrow its PASS JSON', () => {
  const row = clone(); row.process.exitCode = 17;
  assert(auditFanTestResult(row).some(item => item.code === 'TEST_PROCESS_DID_NOT_EXIT_ZERO' && item.stage === 'feedback'));
});
test('a zero exit without natural child exit proof cannot borrow its PASS JSON', () => {
  for (const terminal of [{ naturalExit: false }, { signal: 'SIGTERM' }]) {
    const row = clone(); Object.assign(row.process, terminal);
    assert(auditFanTestResult(row).some(item => item.code === 'TEST_PROCESS_DID_NOT_EXIT_ZERO'));
  }
});
test('an empty or missing original structured report is not a completed test', () => {
  const row = clone(); row.originalReport = null;
  assert(auditFanTestResult(row).some(item => item.code === 'ORIGINAL_STRUCTURED_REPORT_MISSING_OR_FAILED'));
});
test('an original assertion failure stays a failure', () => {
  const row = clone(); row.originalReport.results = [{ ok: false, name: 'negative-original-assertion' }];
  assert(auditFanTestResult(row).some(item => item.code === 'ORIGINAL_ASSERTION_FAILED' && item.stage === 'state'));
});
test('missing runtime boundary receipt stops acceptance', () => {
  const row = clone(); row.runtimeBoundary = null;
  assert(auditFanTestResult(row).some(item => item.code === 'FORBIDDEN_IO_OR_BOUNDARY_RECEIPT_MISSING'));
});
test('source drift is distinct from missing behavior', () => {
  const row = clone(); row.sourceStable = false;
  assert(auditFanTestResult(row).some(item => item.code === 'SOURCE_CHANGED_DURING_TEST' && item.stage === 'consumer'));
});
test('a source string reference is not an actual compiler input hash', () => {
  const row = clone(); row.bundleInputs[0].hashCapturedFromActualLoad = false;
  assert(auditFanTestResult(row).some(item => item.code === 'ACTUAL_BUNDLE_INPUT_HASH_MISSING'));
});
test('a bundle without the real lifecycle cannot stand in for execution', () => {
  const row = clone(); row.bundleInputs = row.bundleInputs.filter(input => input.path !== 'src/bridge/fanHost.ts');
  assert(auditFanTestResult(row).some(item => item.code === 'REAL_PRODUCT_LIFECYCLE_NOT_BUNDLED'));
});
async function guardProbe(source) {
  assert(unitRoot && path.isAbsolute(unitRoot), 'EXPLICIT_OWNED_UNIT_ROOT_REQUIRED');
  fs.mkdirSync(unitRoot, { recursive: true });
  const caseRoot = fs.mkdtempSync(path.join(unitRoot, 'boundary-'));
  const receiptPath = path.join(caseRoot, 'runtime-boundary.json');
  const configuration = path.join(caseRoot, 'configuration.json');
  const entry = path.join(caseRoot, 'entry.mjs');
  fs.writeFileSync(configuration, JSON.stringify({ caseRoot, receiptPath, readFiles: [] }));
  fs.writeFileSync(entry, source);
  const result = await new Promise(resolve => execFile(process.execPath,
    ['--import', pathToFileURL(path.join(directory, 'runtime-guard.mjs')).href, entry],
    { env: { ...process.env, NODE_OPTIONS: '', YMCC_FAN_GLOBAL_BOUNDARY: configuration }, cwd: caseRoot, windowsHide: true, timeout: 5000 },
    (error, stdout, stderr) => resolve({ error, stdout, stderr })));
  assert.equal(result.error, null, result.stderr);
  return { caseRoot, report: JSON.parse(fs.readFileSync(receiptPath, 'utf8')) };
}
test('the child can write and read only its own fixture evidence', async () => {
  const result = await guardProbe("import fs from 'node:fs';fs.writeFileSync('own.json','{}');fs.readFileSync('own.json','utf8');");
  assert.equal(result.report.status, 'PASS');
  assert(result.report.allowedWriteCount > 0);
});
test('caught outside-write attempts cannot manufacture a green boundary', async () => {
  const result = await guardProbe("import fs from 'node:fs';import path from 'node:path';try{fs.writeFileSync(path.resolve('..','forbidden-outside.json'),'{}');}catch{}console.log('caller-caught');");
  assert.equal(result.report.status, 'FAIL');
  assert(result.report.denied.some(row => row.operation === 'fs.writeFileSync'));
  assert.equal(fs.existsSync(path.join(path.dirname(result.caseRoot), 'forbidden-outside.json')), false);
});
test('network requests are rejected before any socket is opened', async () => {
  const result = await guardProbe("try{await fetch('http://127.0.0.1:9/no-connection');}catch{}");
  assert.equal(result.report.status, 'FAIL');
  assert(result.report.denied.some(row => row.operation === 'fetch'));
});
test('child process calls never reach a real executable', async () => {
  const result = await guardProbe("import{spawn}from'node:child_process';import path from'node:path';try{spawn(path.resolve('never-created-guard-probe.exe'));}catch{}");
  assert.equal(result.report.status, 'FAIL');
  assert(result.report.denied.some(row => row.operation === 'child_process.spawn'));
});
test('native library calls are rejected even if the caller catches the error', async () => {
  const result = await guardProbe("try{process.dlopen({},'never-created-guard-probe.node');}catch{}");
  assert.equal(result.report.status, 'FAIL');
  assert(result.report.denied.some(row => row.operation === 'process.dlopen'));
});
