import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import childProcess, { execFile } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { promisify } from 'node:util';
import { createFixtureCaseScratch } from '../../boot_modes_fixture/harness.mjs';
import { indexLogCorpus, buildLogReplayPlan } from './log-corpus.mjs';

// Synthetic fixtures only: no actual logs, application/Host launches or sleep.
const relativeToWorkspace = path.relative('G:/YeManCC-Work', import.meta.dirname);
const localWorkspace = process.platform === 'win32' && !path.isAbsolute(relativeToWorkspace) &&
  relativeToWorkspace !== '..' && !relativeToWorkspace.startsWith('..' + path.sep);
const python = process.env.YMCC_SIM_PYTHON ?? (localWorkspace
  ? 'G:/YeManCC-Work/Environment/Toolchains/python-embed/3.13.17/python.exe'
  : path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe'));
const options = { pythonPath: python };
const runFile = promisify(execFile);
const reader = fileURLToPath(new URL('./log-zip-reader.py', import.meta.url));
const stamp = '2026-10-18T14:20:00.000Z';
const sleep = (extra = {}) => ({ time: stamp, event: 'sleep-retry-request', details: { generation: 3, requestError: 0 }, ...extra });
const fan = (extra = {}) => ({ timestampUtc: stamp, eventName: 'api.enable.hc-write-failure', ...extra });
const jsonl = (...records) => records.map(record => JSON.stringify(record)).join('\n') + '\n';
function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function zip(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name), localName = Buffer.from(entry.localName ?? entry.name);
    const body = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data ?? '');
    const method = entry.method ?? 0, compressed = method === 8 ? deflateRawSync(body) : body;
    const checksum = entry.crc ?? crc32(body), flags = entry.flags ?? 0x800;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8); local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18); local.writeUInt32LE(body.length, 22); local.writeUInt16LE(localName.length, 26);
    locals.push(local, localName, compressed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50); central.writeUInt16LE(0x314, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8); central.writeUInt16LE(method, 10); central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20); central.writeUInt32LE(body.length, 24);
    central.writeUInt16LE(name.length, 28); central.writeUInt32LE(entry.externalAttr ?? 0, 38); central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + localName.length + compressed.length;
  }
  const directory = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
function fixture(t, entries, folder = 'MSI G3E') {
  const scratch = createFixtureCaseScratch('G:/YeManCC-Work/Testing/YMCC/Workspace'), root = scratch.root;
  t.after(() => scratch.remove());
  const dir = path.join(root, folder); fs.mkdirSync(dir);
  const archivePath = path.join(dir, 'fixture.zip');
  fs.writeFileSync(archivePath, zip(entries));
  return { root, archivePath, dir };
}
const hasCode = (result, code) => result.diagnostics.some(d => d.code === code);

test('workspace ZIP reader passes G-only temp settings without changing its parent', {skip:!localWorkspace}, async t => {
  const f = fixture(t, [{name:'sleep-facts.log', data:jsonl(sleep())}]);
  const launch = childProcess.execFile;
  const previous = process.env.TEMP;
  let observed;
  const mock = t.mock.method(childProcess, 'execFile', (exe, args, opts, callback) => {
    observed = opts.env;
    return launch(exe, args, opts, callback);
  });
  try {
    process.env.TEMP = 'C:/outside-workspace';
    syncBuiltinESMExports();
    const plan = await buildLogReplayPlan(f.archivePath, options);
    assert.equal(plan.status, 'READY');
    for (const key of ['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR']) {
      assert.equal(observed[key], path.resolve('G:/YeManCC-Work/Temp'));
    }
    assert.equal(process.env.TEMP, 'C:/outside-workspace');
    assert.ok(plan.sourceHashes.some(row => row.path === 'tools/boot_modes_fixture/harness.mjs'));
  } finally {
    if (previous === undefined) delete process.env.TEMP;
    else process.env.TEMP = previous;
    mock.mock.restore();
    syncBuiltinESMExports();
  }
});

test('global log output checks available space before creating missing parents', async t => {
  const { main } = await import('./cli.mjs');
  const f = fixture(t, []);
  const out = path.join(f.root, 'missing', 'reports');
  const args = ['--mode', 'corpus', '--log-root', f.dir, '--python', python];
  const stat = t.mock.method(fs, 'statfsSync', () => ({bavail:196607n, bsize:4096n}));
  const mkdir = t.mock.method(fs, 'mkdirSync');
  for (const code of ['BUDGET_INSUFFICIENT_DISK_SPACE', 'BUDGET_EVIDENCE_VOLUME_UNAVAILABLE']) {
    if (code === 'BUDGET_EVIDENCE_VOLUME_UNAVAILABLE') {
      stat.mock.mockImplementation(() => { throw Error('controlled volume query failure'); });
    }
    await assert.rejects(main([...args, '--out-dir', out]), {code});
    assert.equal(fs.existsSync(path.dirname(out)), false);
  }
  assert.equal(mkdir.mock.callCount(), 0);
  assert.equal(stat.mock.callCount(), 2);
  assert.ok(stat.mock.calls.every(call => call.arguments[0] === f.root));
  const log = t.mock.method(console, 'log', () => {});
  assert.equal(await main(args), 10);
  assert.equal(JSON.parse(log.mock.calls[0].arguments[0]).summary.archiveCount, 1);
  assert.equal(stat.mock.callCount(), 2);
  assert.equal(mkdir.mock.callCount(), 0);
});

test('global CLI validates the workspace evidence parent before creating a run directory', async t => {
  const { main } = await import('./cli.mjs');
  const f = fixture(t, []);
  const mkdir = fs.mkdirSync;
  const mkdtemp = fs.mkdtempSync;
  const log = console.log;
  const printed = [];
  fs.mkdirSync = fs.mkdtempSync = () => assert.fail('A default log preflight must not open an evidence directory');
  console.log = value => printed.push(value);
  try {
    assert.equal(await main(['--mode', 'corpus', '--log-root', f.dir, '--python', python]), 10);
    assert.equal(printed.length, 1);
    assert.equal(JSON.parse(printed[0]).summary.archiveCount, 1);
  } finally {
    fs.mkdirSync = mkdir;
    fs.mkdtempSync = mkdtemp;
    console.log = log;
  }
  await assert.rejects(main(['--mode', 'corpus', '--out-dir', 'C:/ymcc-test-no-write']), /must be inside G:/);
  const link = path.join(f.root, 'redirect');
  fs.symlinkSync(f.dir, link, 'junction');
  try {
    await assert.rejects(main(['--mode', 'corpus', '--out-dir', path.join(link, 'reports')]), /must use ordinary directories/);
    assert.deepEqual(fs.readdirSync(f.dir), ['fixture.zip']);
  } finally {
    fs.unlinkSync(link);
  }
  const out = path.join(f.root, 'reports');
  assert.equal(await main(['--mode', 'corpus', '--log-root', f.dir, '--out-dir', out, '--python', python]), 10);
  const [run] = fs.readdirSync(out);
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, run, 'log-corpus.json'))).summary.archiveCount, 1);

  const corpusArgs = ['--mode', 'corpus', '--log-root', f.dir, '--out-dir', out, '--python', python];
  const write = fs.writeFileSync;
  const partial = t.mock.method(fs, 'writeFileSync', (file, value, opts) => {
    if (typeof value === 'string' && value.includes('"archiveCount"')) {
      write(file, value.slice(0, 8), opts);
      throw Object.assign(Error('injected partial report write'), { code: 'ENOSPC' });
    }
    return write(file, value, opts);
  });
  try {
    await assert.rejects(main(corpusArgs), { code: 'ENOSPC' });
    assert.deepEqual(fs.readdirSync(out), [run]);
  } finally {
    partial.mock.restore();
  }

  const linkReport = fs.linkSync;
  let collisionDir;
  const collision = t.mock.method(fs, 'linkSync', (pending, final) => {
    collisionDir = path.dirname(final);
    assert.equal(fs.existsSync(final), false);
    assert.equal(JSON.parse(fs.readFileSync(pending)).summary.archiveCount, 1);
    write(final, 'existing report', { flag: 'wx' });
    return linkReport(pending, final);
  });
  try {
    await assert.rejects(main(corpusArgs), { code: 'EEXIST' });
    assert.deepEqual(fs.readdirSync(collisionDir), ['log-corpus.json']);
    assert.equal(fs.readFileSync(path.join(collisionDir, 'log-corpus.json'), 'utf8'), 'existing report');
  } finally {
    collision.mock.restore();
  }

  for (const replaceDirectory of [false, true]) {
    let stagedPath;
    const replacement = t.mock.method(fs, 'linkSync', pending => {
      stagedPath = pending;
      if (replaceDirectory) {
        fs.renameSync(path.dirname(pending), path.dirname(pending) + '-moved');
        fs.mkdirSync(path.dirname(pending));
      } else {
        fs.renameSync(pending, pending + '-moved');
        write(pending, 'replacement staging file', { flag: 'wx' });
      }
      throw Object.assign(Error('injected staging replacement'), { code: 'EIO' });
    });
    try {
      await assert.rejects(main(corpusArgs), { code: 'EIO' });
      if (replaceDirectory) assert.deepEqual(fs.readdirSync(path.dirname(stagedPath)), []);
      else assert.equal(fs.readFileSync(stagedPath, 'utf8'), 'replacement staging file');
    } finally {
      replacement.mock.restore();
    }
  }

  const feedback = path.join(f.root, 'monitor-input.json');
  fs.writeFileSync(f.archivePath, zip([{name:'sleep-facts.log', data:jsonl(sleep())}]));
  fs.writeFileSync(feedback, '{}', {flag:'wx'});
  const replayOut = path.join(f.root, 'replay-reports');
  assert.equal(await main(['--mode', 'replay-plan', '--archive', f.archivePath, '--python', python,
    '--monitor-field-log-input', feedback, '--out-dir', replayOut]), 2);
  const [replayRun] = fs.readdirSync(replayOut);
  const replayDir = path.join(replayOut, replayRun);
  assert.deepEqual(fs.readdirSync(replayDir), ['log-replay-plan.json']);
  const report = JSON.parse(fs.readFileSync(path.join(replayDir, 'log-replay-plan.json')));
  assert.equal(report.status, 'FAIL');
  assert.equal(report.monitorFieldLogFeedback.status, 'REJECTED');
  assert.deepEqual(report.monitorFieldLogFeedback.diagnostics, [{code:'FIELD_INPUT_SCHEMA_INVALID'}]);
  assert.equal(report.sourceArchive.stable, true);
  for (const key of ['events', 'scenarios', 'recommendedAdapterIds', 'adapterRecommendations']) {
    assert.deepEqual(report[key], []);
  }
  for (const key of ['eventCount', 'scenarioCount', 'recommendedAdapterCount']) {
    assert.equal(report.summary[key], 0);
  }
  const checkOut = path.join(f.root, 'check-reports');
  const readCatalogSource = fs.readFileSync;
  const noCatalog = t.mock.method(fs, 'readFileSync', (file, ...args) => {
    if (file instanceof URL && /\/(adapters|extra-adapters)\.mjs$/.test(file.pathname)) assert.fail('Rejected log reached the catalog');
    return readCatalogSource(file, ...args);
  });
  try {
    assert.equal(await main(['--mode', 'log-check', '--archive', f.archivePath, '--python', python,
      '--monitor-field-log-input', feedback, '--out-dir', checkOut]), 2);
    const [checkRun] = fs.readdirSync(checkOut);
    assert.deepEqual(fs.readdirSync(path.join(checkOut, checkRun)), ['log-replay-plan.json']);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(checkOut, checkRun, 'log-replay-plan.json'))), report);
  } finally {
    noCatalog.mock.restore();
  }

  const failedOut = path.join(f.root, 'failed-reports');
  const read = fs.readFileSync;
  const mock = t.mock.method(fs, 'readFileSync', (file, ...args) => {
    if (file instanceof URL && file.pathname.endsWith('/field-log-feedback.mjs')) throw Error('injected analyzer failure');
    return read(file, ...args);
  });
  try {
    for (const mode of ['replay-plan', 'log-check']) {
      await assert.rejects(main(['--mode', mode, '--archive', f.archivePath, '--python', python,
        '--monitor-field-log-input', feedback, '--out-dir', failedOut]), /injected analyzer failure/);
      assert.equal(fs.existsSync(failedOut), false, `${mode} created an evidence directory before analysis completed`);
    }
  } finally {
    mock.mock.restore();
  }
  const signalParent = path.join(f.root, 'signal-write-failed');
  const signalOut = path.join(signalParent, 'nested');
  const signalWrite = t.mock.method(fs, 'writeFileSync', (file, value, opts) => {
    if (typeof value === 'string' && value.includes('"ymcc-log-replay-plan"')) {
      write(file, value.slice(0, 8), opts);
      throw Object.assign(Error('injected partial signal plan write'), { code: 'ENOSPC' });
    }
    assert.fail('Signal consumer ran after plan write failure');
  });
  try {
    await assert.rejects(main(['--mode', 'signal-check', '--archive', f.archivePath, '--python', python,
      '--out-dir', signalOut]), { code: 'ENOSPC' });
    assert.equal(fs.existsSync(signalParent), false);
    assert(fs.existsSync(f.root));
  } finally {
    signalWrite.mock.restore();
  }

  const vanishedParent = path.join(f.root, 'vanished-inner-report');
  const vanishedOut = path.join(vanishedParent, 'nested');
  const vanished = t.mock.method(fs, 'linkSync', pending => {
    const runDir = path.dirname(pending);
    assert.equal(path.dirname(runDir), vanishedOut);
    fs.unlinkSync(pending);
    fs.rmdirSync(runDir);
    fs.rmdirSync(vanishedOut);
    throw Object.assign(Error('injected missing report directory'), { code: 'ENOENT' });
  });
  try {
    await assert.rejects(main(['--mode', 'signal-check', '--archive', f.archivePath, '--python', python,
      '--out-dir', vanishedOut]), { code: 'ENOENT' });
    assert.equal(vanished.mock.callCount(), 1);
    assert.equal(fs.existsSync(vanishedParent), false);
    assert.ok(fs.existsSync(f.archivePath));
  } finally {
    vanished.mock.restore();
  }
});

test('log-check does not report a disk-skipped recipe as executed', async t => {
  const { main } = await import('./cli.mjs');
  const f = fixture(t, [{name:'fan-host.jsonl', data:jsonl(fan({eventName:'startup.handshake', details:{
    hostMode:'real-hc-unavailable', hardwareCapable:false, hardwareWritesEnabled:false, hardwareWritesObserved:false,
  }}))}]);
  const out = path.join(f.root, 'check');
  const stat = t.mock.method(fs, 'statfsSync', () => ({bavail:stat.mock.callCount()<2?196608n:196607n, bsize:4096n}));
  assert.equal(await main(['--mode', 'log-check', '--archive', f.archivePath, '--python', python,
    '--domain', 'fan', '--out-dir', out]), 10);
  assert.equal(stat.mock.callCount(), 3);
  const [run] = fs.readdirSync(out);
  const runDir = path.join(out, run);
  const result = JSON.parse(fs.readFileSync(path.join(runDir, 'result.json')));
  assert.deepEqual(result.results.map(({id,status}) => [id,status]), [['fan.hc-init-unavailable','NOT_RUN_DISK_SPACE']]);
  assert.equal(fs.existsSync(path.join(runDir, 'cases')), false);
  assert.deepEqual(result.logDriven.executedRecipeIds, []);
});

test('log-check saves a verifiable monitor reference after executing the recommended recipe', async t => {
  const { main } = await import('./cli.mjs');
  const { MONITOR_FIELD_FEEDBACK_SCHEMA } = await import('./monitor-notice-lifecycle/field-log-feedback.mjs');
  const f = fixture(t, [{ name: 'fan-host.jsonl', data: jsonl(fan({ eventName: 'startup.handshake', details: {
    hostMode: 'real-hc-unavailable', hardwareCapable: false, hardwareWritesEnabled: false, hardwareWritesObserved: false,
  } })) }]);
  const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
  const tuple = { pid: 2345, buildSha256: 'b'.repeat(64), nativeGeneration: 4 };
  const kinds = ['native-lifecycle', 'frontend-trace'];
  const input = path.join(f.root, 'monitor-input.json');
  fs.writeFileSync(input, JSON.stringify({ schema: MONITOR_FIELD_FEEDBACK_SCHEMA,
    sourceArchiveSha256: sha256(fs.readFileSync(f.archivePath)),
    manifest: { schema: 'ymcc.monitor-field-log-cohorts.v1', fixtureScope: 'ORDINARY_EXPORT_UNVERIFIED',
      cohorts: [{ sourceTuple: tuple, sources: kinds.map(kind => ({ kind, sha256: sha256(''), sourceTuple: tuple,
        generationBinding: 'verified-single-native-generation-slice', coverage: 'partial' })) }] },
    streams: kinds.map((kind, i) => ({ cohortIndex: 0, kind, jsonl: i === 0 ? 'PRIVATE_RAW_SENTINEL' : '' })),
  }), { flag: 'wx' });
  const out = path.join(f.root, 'check');
  assert.equal(await main(['--mode', 'log-check', '--archive', f.archivePath, '--python', python,
    '--domain', 'fan', '--monitor-field-log-input', input, '--out-dir', out]), 10);
  const [run] = fs.readdirSync(out);
  const runDir = path.join(out, run);
  const resultBytes = fs.readFileSync(path.join(runDir, 'result.json'));
  const result = JSON.parse(resultBytes);
  assert.deepEqual(result.results.map(({ id, status }) => [id, status]), [['fan.hc-init-unavailable', 'PASS']]);
  assert.deepEqual(result.logDriven.executedRecipeIds, ['fan.hc-init-unavailable']);
  assert.deepEqual(result.verdict, { status: 'INCOMPLETE_LIFECYCLE_ACCEPTANCE', exitCode: 10 });
  const lifecycleBytes = fs.readFileSync(path.join(runDir, 'lifecycle-acceptance.json'));
  const lifecycle = JSON.parse(lifecycleBytes);
  assert.deepEqual(result.lifecycleAcceptance, { status: lifecycle.status, summary: lifecycle.summary, reference: {
    path: 'lifecycle-acceptance.json', jsonPointer: '', bytes: lifecycleBytes.length, sha256: sha256(lifecycleBytes),
  } });
  const embeddedLifecycle = { ...result, lifecycleAcceptance: lifecycle };
  const lifecycleBytesSaved = Buffer.byteLength(JSON.stringify(embeddedLifecycle)) - resultBytes.length;
  assert(lifecycleBytesSaved > 0);
  t.diagnostic(`lifecycle reference saved ${lifecycleBytesSaved} bytes`);
  assert(fs.readdirSync(runDir).every(name => !name.endsWith('.pending')));
  const plan = fs.readFileSync(path.join(runDir, 'log-replay-plan.json'));
  const { status: planStatus, monitorFieldLogFeedback } = JSON.parse(plan);
  assert.equal(planStatus, 'READY');
  assert.equal(monitorFieldLogFeedback.status, 'DIFFERENCE');
  assert(monitorFieldLogFeedback.diagnostics.length > 0);
  assert.doesNotMatch(plan.toString(), /PRIVATE_RAW_SENTINEL/);
  assert.deepEqual(result.logDriven.monitorFieldLogFeedback, { status: 'DIFFERENCE', reference: {
    path: 'log-replay-plan.json', jsonPointer: '/monitorFieldLogFeedback', bytes: plan.length, sha256: sha256(plan),
  } });
  const duplicated = { ...result, logDriven: { ...result.logDriven, monitorFieldLogFeedback } };
  const bytesSaved = Buffer.byteLength(JSON.stringify(duplicated)) - resultBytes.length;
  assert(bytesSaved > 0);
  t.diagnostic(`result.json saved ${bytesSaved} bytes versus embedding the same analysis`);

  const catalogBytes = fs.readFileSync(path.join(runDir, 'catalog.json'));
  const catalog = JSON.parse(catalogBytes);
  const planBytes = fs.readFileSync(path.join(runDir, 'plan.json'));
  const executionPlan = JSON.parse(planBytes);
  const identity = { path: 'catalog.json', bytes: catalogBytes.length, sha256: sha256(catalogBytes) };
  assert.deepEqual(result.catalogReference, { ...identity, jsonPointer: '' });
  assert.deepEqual(executionPlan.ownershipCatalogReference, { ...identity, jsonPointer: '/ownershipCatalog' });
  assert(!('catalog' in result) && !('ownershipCatalog' in result) && !('ownershipCatalog' in executionPlan));
  assert(catalog.surfaces.length > 0 && catalog.ownershipCatalog);
  assert.equal(result.coverageGaps, catalog.surfaces.filter(item => item.coverage === 'NOT_COVERED' || item.domain === 'unclassified').length);
  const coverageBytes = fs.readFileSync(path.join(runDir, 'coverage-work-items.json'));
  assert.match(fs.readFileSync(path.join(runDir, 'report.md'), 'utf8'), new RegExp(`自动发现 ${catalog.surfaces.length} 个功能入口`));
  const { catalogReference, ...plainResult } = result;
  const { ownershipCatalogReference, ...plainPlan } = executionPlan;
  const oldBytes = Buffer.byteLength(JSON.stringify({ ...plainResult, catalog, ownershipCatalog: catalog.ownershipCatalog }))
    + Buffer.byteLength(JSON.stringify({ ...plainPlan, ownershipCatalog: catalog.ownershipCatalog }));
  assert(oldBytes > resultBytes.length + planBytes.length);
  t.diagnostic(`catalog references saved ${oldBytes - resultBytes.length - planBytes.length} bytes across result.json and plan.json`);
  let whitespaceBytesSaved = 0;
  for (const bytes of [catalogBytes, planBytes, plan, lifecycleBytes, resultBytes, coverageBytes]) {
    const parsed = JSON.parse(bytes);
    assert.equal(bytes.toString('utf8'), JSON.stringify(parsed));
    whitespaceBytesSaved += Buffer.byteLength(JSON.stringify(parsed, null, 2)) - bytes.length;
  }
  assert(whitespaceBytesSaved > 0);
  t.diagnostic(`compact JSON saved another ${whitespaceBytesSaved} bytes across the six log-check reports`);

  const { writeReport } = await import('./cli.mjs');
  const reportPath = path.join(runDir, 'report.md');
  const initialReport = fs.readFileSync(reportPath);
  const before = fs.readdirSync(runDir);
  assert.throws(() => writeReport(result, runDir), { code: 'EEXIST' });
  assert.deepEqual(fs.readFileSync(reportPath), initialReport);
  const write = fs.writeFileSync;
  const fault = t.mock.method(fs, 'writeFileSync', (file, content, opts) => {
    assert.equal(typeof file, 'number');
    write(file, content.slice(0, 8), opts);
    throw Object.assign(Error('injected partial markdown write'), { code: 'ENOSPC' });
  });
  try {
    assert.throws(() => writeReport(result, runDir), { code: 'ENOSPC' });
  } finally {
    fault.mock.restore();
  }
  assert.deepEqual(fs.readdirSync(runDir), before);
  assert.deepEqual(fs.readFileSync(reportPath), initialReport);
  assert.deepEqual(fs.readFileSync(path.join(runDir, 'result.json')), resultBytes);
});

test('stdout-only corpus and replay preflight keep their exit codes without creating evidence', async t => {
  const f = fixture(t, [{ name: 'sleep-facts.log', data: jsonl(sleep()) }]);
  const cli = fileURLToPath(new URL('./cli.mjs', import.meta.url));
  const invoke = (args, explicit = true) => runFile(process.execPath, [cli, ...args, '--python', python, ...(explicit ? ['--stdout-only'] : [])], {
    env: { ...process.env, LOCALAPPDATA: f.root }, windowsHide: true, timeout: 30000,
  }).then(result => ({ ...result, code: 0 }), error => error);
  const cases = [
    [['--mode', 'corpus', '--log-root', f.dir], 0, 'READY'],
    [['--mode', 'replay-plan', '--archive', f.archivePath], 12, 'READY'],
  ];
  for (const [args, code, status] of cases) {
    for (const explicit of [false, true]) {
      const called = await invoke(args, explicit);
      assert.equal(called.code, code, called.stderr);
      assert.equal(JSON.parse(called.stdout).status, status);
    }
  }
  if (localWorkspace) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== 'YMCC_SIM_PYTHON'));
    const called = await runFile(process.execPath, [cli, ...cases[0][0], '--stdout-only'], {
      env: {...env, LOCALAPPDATA:f.root}, windowsHide:true, timeout:30000,
    });
    assert.equal(JSON.parse(called.stdout).status, 'READY');
  }
  fs.writeFileSync(f.archivePath, Buffer.alloc(389120));
  const rejected = await invoke(['--mode', 'replay-plan', '--archive', f.archivePath]);
  assert.equal(rejected.code, 2);
  assert.ok(hasCode(JSON.parse(rejected.stdout), 'ARCHIVE_ALL_ZERO'));
  for (const args of [['--mode', 'log-check'], [...cases[1][0], '--out-dir', path.join(f.root, 'explicit')]]) {
    const invalid = await invoke(args);
    assert.equal(invalid.code, 3);
    assert.match(invalid.stderr, /STDOUT_ONLY_REQUIRES_READ_ONLY_MODE_WITHOUT_OUT_DIR/);
  }
  assert.deepEqual(fs.readdirSync(f.root), [path.basename(f.dir)]);
});

test('zero-filled export is rejected without replay; a zero tail alone is not proof', async t => {
  const f = fixture(t, []);
  const bytes = Buffer.alloc(389120);
  for (const [offset, code] of [[null, 'ARCHIVE_ALL_ZERO'], [68, 'INVALID_ZIP']]) {
    if (offset !== null) bytes[offset] = 1;
    fs.writeFileSync(f.archivePath, bytes);
    const result = await buildLogReplayPlan(f.archivePath, options);
    assert.equal(result.status, 'FAIL');
    assert.deepEqual(result.diagnostics.map(d => d.code), [code]);
    assert.deepEqual(result.diagnostics[0].rejectedArchiveBytes, offset === null
      ? { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') } : undefined);
    assert.deepEqual(result.events, []);
    assert.deepEqual(result.scenarios, []);
    assert.equal(result.sourceArchive, null);
  }
  fs.writeFileSync(f.archivePath, Buffer.alloc(389120));
  const script = `import json,os,runpy,sys
m=runpy.run_path(sys.argv[1],run_name="fixture_reader")
Reader=m["Reader"]; original=Reader.central
def changed(self,stream):
 try: return original(self,stream)
 except m["Rejected"] as error:
  assert str(error)=="ARCHIVE_ALL_ZERO"
  before=os.stat(sys.argv[2])
  with open(sys.argv[2],"r+b") as writer: writer.write(b"x")
  os.utime(sys.argv[2],ns=(before.st_atime_ns,before.st_mtime_ns))
  raise
Reader.central=changed
print(json.dumps(Reader(m["CAPS"],[]).run(sys.argv[2],"replay")))`;
  const { stdout } = await runFile(python, ['-I', '-B', '-c', script, reader, f.archivePath], { windowsHide: true, timeout: 10000 });
  const changed = JSON.parse(stdout);
  assert.equal(changed.status, 'INCOMPLETE');
  assert.deepEqual(changed.diagnostics.map(d => d.code), ['ARCHIVE_CHANGED']);
  assert.equal(changed.diagnostics[0].rejectedArchiveBytes, undefined);
  assert.deepEqual(changed.events, []);
  assert.equal(changed.sourceArchive, null);
});

test('Decky sidebar ZIP keeps verification, panel and manual repair as separate observations', async t => {
  const live = {diagnosticSchema:2, modeReadPath:'live-path', launchMode:'bigpicture',
    modeKnown:true, modeRunning:true, modeIdentityConfirmed:true};
  const f = fixture(t, [{ name: 'decky-sidebar.log.1', data: jsonl(
    { ...live, time: stamp, event: 'steam-mode-read', deckyClientVerifiedKnown: true, deckyClientVerified: true, deckyQamPanelState: 'unobserved', url: 'SECRET' },
    { time: stamp, event: 'manual-repair', ok: true, mutated: true, reason: 'SECRET' },
    { ...live, modeReadPath:'cache', time: stamp, event: 'steam-mode-read', deckyClientVerifiedKnown: false, deckyQamPanelState: 'native-ready-commit' },
    { ...live, modeIdentityConfirmed:1, time: stamp, event: 'steam-mode-read', deckyQamPanelState: 'committed' },
    { time: stamp, event: 'connection-recovery', outcome: 'SECRET' }) }]);
  const result = await buildLogReplayPlan(f.archivePath, { ...options, domains: ['input'] });
  assert.equal(result.status, 'READY');
  assert.deepEqual(result.events.map(e => [e.event, e.line, e.deckyClientVerified, e.deckyQamPanelState]), [
    ['decky-sidebar.steam-mode-read', 1, true, 'unobserved'],
    ['decky-sidebar.manual-repair', 2, undefined, undefined],
    ['decky-sidebar.steam-mode-read', 3, undefined, 'native-ready-commit'],
    ['decky-sidebar.steam-mode-read', 4, undefined, 'committed'],
  ]);
  assert.deepEqual(result.events.map(e => e.deckyQamPanelQualification),
    ['live-bigpicture', undefined, 'unqualified', 'unqualified']);
  assert.deepEqual(result.summary.deckyPanelRows, {
    scope: 'projected-rows-from-crc-verified-members-only', exportWriterAttribution: 'not-evaluated',
    liveBigPicture: { unobserved: 1, committed: 0, 'native-ready-commit': 0 }, unqualified: 2,
  });
  assert.equal(result.events[1].ok, true);
  assert.equal(result.events[1].mutated, true);
  assert.equal(result.events[2].deckyClientVerifiedKnown, false);
  assert.ok(result.scenarios.every(s => !s.causalClaims && s.schedule.every(e => e.action === 'observe')));
  assert.deepEqual(result.recommendedAdapterIds, []);
  assert.doesNotMatch(JSON.stringify(result), /SECRET/);
  const excluded = await buildLogReplayPlan(f.archivePath, { ...options, domains: ['fan'] });
  assert.equal(excluded.events.length, 0);
  assert.ok(!Object.hasOwn(excluded.summary, 'deckyPanelRows'));
});

test('Decky sidebar omits malformed or contradictory receipt fields', async t => {
  const f = fixture(t, [{ name: 'decky-sidebar.log', data: jsonl(
    { time: stamp, event: 'steam-mode-read', deckyClientVerifiedKnown: false, deckyClientVerified: true, deckyQamPanelState: 'SECRET', details: { deckyClientVerifiedKnown: true } },
    { time: stamp, event: 'manual-repair', ok: 'true', mutated: 1 }) }]);
  const result = await buildLogReplayPlan(f.archivePath, options);
  assert.equal(result.status, 'INCOMPLETE');
  for (const field of ['VERIFICATION', 'PANEL', 'REPAIR']) assert.ok(hasCode(result, `DECKY_${field}_FIELD_UNSUPPORTED`));
  for (const key of ['deckyClientVerified', 'deckyClientVerifiedKnown', 'deckyQamPanelState']) assert.ok(!Object.hasOwn(result.events[0], key));
  assert.ok(!Object.hasOwn(result.events[1], 'ok') && !Object.hasOwn(result.events[1], 'mutated'));
  assert.doesNotMatch(JSON.stringify(result), /SECRET/);
});

test('bounded zero padding after ZIP end permits replay and remains in the archive identity', async t => {
  const f = fixture(t, [{ name: 'sleep-facts.log', data: jsonl(sleep()) }]);
  fs.appendFileSync(f.archivePath, Buffer.alloc(8192));
  const bytes = fs.readFileSync(f.archivePath);
  const result = await buildLogReplayPlan(f.archivePath, options);
  assert.equal(result.status, 'READY', JSON.stringify(result.diagnostics));
  assert.equal(result.events.length, 1);
  assert.equal(result.sourceArchive.bytes, bytes.length);
  assert.equal(result.sourceArchive.sha256, createHash('sha256').update(bytes).digest('hex'));
});

for (const [name, suffix] of [['nonzero', Buffer.from([0, 1, 0])], ['oversized', Buffer.alloc(8193)]]) {
  test(`rejects a ${name} ZIP trailer before replay`, async t => {
    const f = fixture(t, [{ name: 'sleep-facts.log', data: jsonl(sleep()) }]);
    fs.appendFileSync(f.archivePath, suffix);
    const result = await buildLogReplayPlan(f.archivePath, options);
    assert.equal(result.status, 'FAIL');
    assert.ok(hasCode(result, 'INVALID_ZIP_END'));
    assert.deepEqual(result.events, []);
  });
}

test('index reads central metadata, masks excluded names, and binds exact compressed bytes', async t => {
  const f = fixture(t, [{ name: 'logs/sleep-facts.log', data: Buffer.from([0xff]) },
    { name: 'settings/SECRET-session-token-game-title.json', data: 'SECRET-ORIGINAL-CONFIG' }]);
  const result = await indexLogCorpus(f.root, options);
  assert.equal(result.status, 'READY');
  assert.equal(result.summary.archiveCount, 1);
  assert.equal(result.summary.memberCount, 2);
  assert.equal(result.summary.contentRead, false);
  const a = result.archives[0];
  assert.equal(a.summary.contentBytesRead, 0);
  assert.equal(a.summary.memberBytesFetched, 0);
  assert.equal(a.sourceArchive.stable, true);
  assert.equal(a.sourceArchive.bytes, fs.statSync(f.archivePath).size);
  assert.equal(a.sourceArchive.sha256, createHash('sha256').update(fs.readFileSync(f.archivePath)).digest('hex'));
  assert.match(a.sourceArchive.mtimeUtc, /Z$/);
  assert.deepEqual(a.operatorLabel, { value: 'MSI G3E', provenance: 'operator-label', detected: false });
  assert.equal(a.members[1].basename, undefined);
  assert.doesNotMatch(JSON.stringify(result), /SECRET|game-title/);
});

test('corpus distinguishes stable byte-identical copies from unrelated or rejected archives', async t => {
  const f = fixture(t, [{ name: 'sleep-facts.log', data: 'a' }]);
  fs.copyFileSync(f.archivePath, path.join(f.dir, 'same.zip'));
  fs.writeFileSync(path.join(f.dir, 'same-size.zip'), zip([{ name: 'sleep-facts.log', data: 'b' }]));
  for (const name of ['invalid-a.zip', 'invalid-b.zip']) fs.writeFileSync(path.join(f.dir, name), Buffer.alloc(128));
  const result = await indexLogCorpus(f.root, options);
  const byName = Object.fromEntries(result.archives.map(a => [path.basename(a.archivePath), a]));
  assert.equal(result.status, 'FAIL');
  assert.equal(result.summary.archiveCount, 5);
  assert.equal(result.summary.uniqueStableArchiveCount, 2);
  assert.equal(result.summary.duplicateArchiveCount, 1);
  assert.equal(byName['same.zip'].duplicateOfArchiveId, byName['fixture.zip'].id);
  assert.equal(byName['same-size.zip'].sourceArchive.bytes, byName['fixture.zip'].sourceArchive.bytes);
  for (const name of ['same-size.zip', 'invalid-a.zip', 'invalid-b.zip']) assert.equal(byName[name].duplicateOfArchiveId, undefined);
});

test('known observations produce mock schedules with no secrets or inferred presets/commands', async t => {
  const f = fixture(t, [{ name: 'sleep-facts.log', data: jsonl(sleep({ details: { generation: 7, requestError: 5,
    commandLine: 'SECRET-COMMAND', gameName: 'SECRET-GAME', session: 'SECRET-SESSION', token: 'SECRET-TOKEN' } }),
    sleep({ time: '2026-10-18T14:20:00.125Z' })) },
    { name: 'fan-host-fault.log', data: jsonl(fan({ details: { command: 'SECRET-NATIVE', error: 'SECRET-STACK' } })) }]);
  const p = await buildLogReplayPlan(f.archivePath, options);
  assert.equal(p.status, 'READY');
  assert.deepEqual(p.events.filter(e => e.domain === 'sleep').map(e => e.atMs), [0, 125]);
  assert.equal(p.events[0].generation, 7); assert.equal(p.events[0].errorCode, 5);
  assert.deepEqual(p.recommendedAdapterIds, ['sleep.host-forms', 'sleep.host-typeseries', 'sleep.host-rapidwake']);
  assert.ok(p.events.every(e => e.target === 'owned-mock-only'));
  assert.ok(p.scenarios.every(s => s.target === 'owned-mock-only' && s.causalClaims === false && s.schedule.every(e => e.action === 'observe')));
  assert.equal(p.permissions.hardwareWrite, false); assert.equal(p.permissions.systemSleep, false);
  assert.equal(p.events.find(e => e.domain === 'fan').preset, undefined);
  assert.doesNotMatch(JSON.stringify(p), /SECRET|commandLine|gameName|session|token|stack/i);
});

test('domain filter uses producer type and ignores invalid encoding in excluded input', async t => {
  const f = fixture(t, [{ name: 'native-lifecycle.log', data: Buffer.from([0xff]) },
    { name: 'yeman-fan-host20261018.log', data: '2026-10-18 22:20:53.100 +08:00 [ERR] SECRET-MESSAGE\n' },
    { name: 'sleep-facts.log', data: jsonl(sleep()) }]);
  const p = await buildLogReplayPlan(f.archivePath, { ...options, domains: ['fan'] });
  assert.equal(p.status, 'READY'); assert.equal(p.events.length, 1);
  assert.equal(p.events[0].event, 'fan-host.error-observed');
  assert.equal(p.events[0].time, '2026-10-18 22:20:53.100+08:00');
  assert.deepEqual(p.recommendedAdapterIds, []);
  assert.equal(p.summary.completeMemberCount, 1); assert.equal(p.summary.selectedMemberCount, 1);
  assert.doesNotMatch(JSON.stringify(p), /SECRET-MESSAGE/);
});

test('default event budget gives fan and sleep a share after dense input history', async t => {
  const dense = jsonl(...Array.from({ length: 30 }, () => ({ time: stamp, event: 'input-host-started' })));
  const f = fixture(t, [{ name: 'native-lifecycle.log.1', data: dense },
    { name: 'fan-host-fault.log', data: jsonl(fan()) }, { name: 'sleep-facts.log', data: jsonl(sleep()) }]);
  const p = await buildLogReplayPlan(f.archivePath, { ...options, limits: { maxEvents: 6 } });
  assert.equal(p.status, 'INCOMPLETE'); assert.ok(hasCode(p, 'MEMBER_EVENT_BUDGET'));
  assert.deepEqual([...new Set(p.events.map(e => e.domain))].sort(), ['fan', 'input', 'sleep']);
  assert.ok(p.events.length <= 6);
});

test('unknown format/event/phase/error code are explicit and cannot escape through fields', async t => {
  const f = fixture(t, [{ name: 'sleep-facts.log', data: 'SECRET-RAW-LINE\n' + jsonl(
    { time: stamp, event: 'SECRET-EVENT' }, sleep({ phase: 'SECRET-PHASE', errorCode: 'SECRET-CODE' })) }]);
  const p = await buildLogReplayPlan(f.archivePath, options);
  assert.equal(p.status, 'INCOMPLETE'); assert.equal(p.events.length, 1);
  assert.ok(p.diagnostics.some(d => d.status === 'UNSUPPORTED'));
  assert.doesNotMatch(JSON.stringify(p), /SECRET/);
});

test('preset is preserved only as an explicitly present known fan preset', async t => {
  const f = fixture(t, [{ name: 'fan-host.jsonl', data: jsonl(fan({ preset: 'balanced', errorCode: '0x80070005' }), fan()) }]);
  const p = await buildLogReplayPlan(f.archivePath, options);
  assert.equal(p.events[0].preset, 'balanced'); assert.equal(p.events[0].errorCode, '0x80070005');
  assert.equal(p.events[1].preset, undefined); assert.deepEqual(p.recommendedAdapterIds, []);
});

test('time regression never produces negative or fabricated schedule offsets', async t => {
  const f = fixture(t, [{ name: 'sleep-facts.log', data: jsonl(sleep(),
    sleep({ time: '2026-10-18T14:19:00Z' }), sleep({ time: '2026-10-18T14:19:30Z' }),
    sleep({ time: '2026-10-18T14:21:00Z' }), sleep({ time: 'SECRET-TIME' })) }]);
  const p = await buildLogReplayPlan(f.archivePath, options);
  assert.equal(p.status, 'INCOMPLETE'); assert.deepEqual(p.events.map(e => e.atMs), [0, null, null, 60000, null]);
  assert.equal(p.scenarios[0].timingStatus, 'UNSUPPORTED'); assert.doesNotMatch(JSON.stringify(p), /SECRET/);
});

for (const [name, entries, code] of [
  ['path traversal', [{ name: '../sleep-facts.log', data: jsonl(sleep()) }], 'UNSAFE_MEMBER_PATH'],
  ['Windows traversal', [{ name: 'safe\\..\\sleep-facts.log' }], 'UNSAFE_MEMBER_PATH'],
  ['alternate data stream', [{ name: 'sleep-facts.log:secret' }], 'UNSAFE_MEMBER_PATH'],
  ['normalized duplicate', [{ name: 'a/sleep-facts.log' }, { name: 'A/sleep-facts.log' }], 'DUPLICATE_MEMBER'],
  ['symlink member', [{ name: 'sleep-facts.log', externalAttr: (0o120777 << 16) >>> 0 }], 'NON_REGULAR_MEMBER'],
  ['encryption', [{ name: 'sleep-facts.log', flags: 1 }], 'ENCRYPTED_MEMBER'],
  ['compression bomb', [{ name: 'sleep-facts.log', data: 'X'.repeat(100000), method: 8 }], 'COMPRESSION_RATIO_LIMIT'],
  ['unsupported compression', [{ name: 'sleep-facts.log', method: 12 }], 'UNSUPPORTED_COMPRESSION'],
  ['huge line', [{ name: 'sleep-facts.log', data: 'X'.repeat(65537) }], 'LINE_TOO_LONG'],
  ['bad encoding', [{ name: 'sleep-facts.log', data: Buffer.from([0xff, 10]) }], 'INVALID_UTF8'],
  ['bad CRC', [{ name: 'sleep-facts.log', data: jsonl(sleep()), crc: 0 }], 'MEMBER_INTEGRITY_FAILED'],
  ['local name mismatch', [{ name: 'sleep-facts.log', localName: 'other-file.log', data: jsonl(sleep()) }], 'MEMBER_INTEGRITY_FAILED'],
  ['duplicate JSON keys', [{ name: 'sleep-facts.log', data: '{"event":"sleep-retry-request","event":"SECRET"}\n' }], 'DUPLICATE_JSON_KEY'],
]) test(`rejects ${name} without a usable schedule`, async t => {
  const f = fixture(t, entries);
  const p = await buildLogReplayPlan(f.archivePath, options);
  assert.equal(p.status, 'FAIL'); assert.ok(hasCode(p, code), JSON.stringify(p.diagnostics));
  assert.deepEqual(p.events, []); assert.deepEqual(p.scenarios, []);
});

test('member/read/line/archive/central/scan budgets are explicit', async t => {
  const f = fixture(t, [{ name: 'sleep-facts.log', data: jsonl(...Array.from({ length: 6 }, () => sleep())) }]);
  for (const [limits, code] of [[{ maxMemberReadBytes: 10 }, 'READ_BYTE_LIMIT'],
    [{ maxTotalReadBytes: 10 }, 'READ_BYTE_LIMIT'], [{ maxLinesPerMember: 1 }, 'LINE_COUNT_LIMIT'],
    [{ maxArchiveBytes: 10 }, 'ARCHIVE_SIZE_LIMIT'], [{ maxCentralDirectoryBytes: 1 }, 'CENTRAL_DIRECTORY_LIMIT']]) {
    const p = await buildLogReplayPlan(f.archivePath, { ...options, limits });
    assert.notEqual(p.status, 'READY'); assert.ok(hasCode(p, code), JSON.stringify(p.diagnostics));
    if (code === 'READ_BYTE_LIMIT') {
      const cap = limits.maxMemberReadBytes ?? limits.maxTotalReadBytes;
      assert.equal(p.summary.contentBytesRead, cap);
      assert.equal(p.summary.memberBytesFetched, cap);
      assert.equal(p.members[0].readBytes, cap);
      assert.equal(p.members[0].integrity, 'PARTIAL_UNVERIFIED');
      assert.deepEqual(p.events, []);
    }
  }
  const record = JSON.stringify(sleep());
  const bufferedLine = record.padEnd(2047) + '\n';
  const buffered = fixture(t, [{ name: 'sleep-facts.log', data: bufferedLine.repeat(3), method: 8 }]);
  const cap = 4096 - 52;
  const partial = await buildLogReplayPlan(buffered.archivePath, { ...options, limits: { maxMemberReadBytes: cap } });
  assert.equal(partial.status, 'INCOMPLETE');
  assert.ok(hasCode(partial, 'READ_BYTE_LIMIT'));
  assert.equal(partial.members[0].integrity, 'PARTIAL_UNVERIFIED');
  assert.equal(partial.summary.contentBytesRead, cap);
  assert.deepEqual(partial.events.map(event => event.line), [1]);
  const aggregate = fixture(t, [
    { name: 'old/sleep-facts.log', data: bufferedLine.repeat(3) },
    { name: 'new/sleep-facts.log', data: bufferedLine },
  ]);
  const shared = await buildLogReplayPlan(aggregate.archivePath, { ...options,
    limits: { maxLinesPerMember: 1, maxTotalReadBytes: 6500 } });
  assert.equal(shared.status, 'INCOMPLETE');
  assert.ok(hasCode(shared, 'LINE_COUNT_LIMIT'));
  assert.ok(hasCode(shared, 'READ_BYTE_LIMIT'));
  assert.deepEqual(shared.members.map(member => member.readBytes), [2048, 356]);
  assert.equal(shared.summary.contentBytesRead, 2404);
  assert.equal(shared.summary.memberBytesFetched, 6500);
  assert.equal(shared.events.length, 1);
  fs.writeFileSync(path.join(f.dir, 'second.zip'), fs.readFileSync(f.archivePath));
  const corpus = await indexLogCorpus(f.root, { ...options, limits: { maxArchives: 1 } });
  assert.equal(corpus.status, 'INCOMPLETE'); assert.ok(hasCode(corpus, 'ARCHIVE_COUNT_LIMIT'));
});

test('archive budget selects the freshest discovered ZIPs across directories', async t => {
  const f = fixture(t, [], 'a-old');
  const next = path.join(f.root, 'z-new');
  fs.mkdirSync(next);
  const old = new Date('2026-10-18T10:00:00Z'), fresh = new Date('2026-10-19T10:00:00Z');
  fs.utimesSync(f.archivePath, old, old);
  for (const name of ['z.zip', 'a.zip']) {
    const file = path.join(next, name);
    fs.writeFileSync(file, zip([{name: 'sleep-facts.log', data: jsonl(sleep())}]));
    fs.utimesSync(file, fresh, fresh);
  }
  const result = await indexLogCorpus(f.root, { ...options, limits: { maxArchives: 1 } });
  assert.equal(result.status, 'INCOMPLETE');
  assert.ok(hasCode(result, 'ARCHIVE_COUNT_LIMIT'));
  assert.equal(result.summary.discoveredArchiveCount, 3);
  assert.equal(result.summary.archiveCount, 1);
  assert.equal(result.summary.selectedArchiveCount, 1);
  assert.equal(result.summary.budgetExcludedArchiveCount, 2);
  assert.equal(result.summary.unprocessedSelectedArchiveCount, 0);
  assert.equal(result.summary.readerInvocationCount, 1);
  assert.equal(result.archives[0].archivePath, path.join(next, 'a.zip'));
  assert.equal(result.archives[0].summary.contentBytesRead, 0);
  const pair = await indexLogCorpus(f.root, { ...options, limits: { maxArchives: 2 } });
  assert.equal(pair.summary.discoveredArchiveCount, 3);
  assert.deepEqual(pair.archives.map(row => [row.id, row.archivePath, row.duplicateOfArchiveId]), [
    ['archive-0001', path.join(next, 'a.zip'), undefined],
    ['archive-0002', path.join(next, 'z.zip'), 'archive-0001'],
  ]);
  const unavailable = await indexLogCorpus(f.root, {
    pythonPath:path.join(f.root,'missing','python.exe'), limits: { maxArchives: 2 },
  });
  assert.equal(unavailable.status, 'BLOCKED');
  assert.ok(hasCode(unavailable, 'ARCHIVE_COUNT_LIMIT'));
  assert.equal(unavailable.summary.discoveredArchiveCount, 3);
  assert.equal(unavailable.summary.selectedArchiveCount, 2);
  assert.equal(unavailable.summary.budgetExcludedArchiveCount, 1);
  assert.equal(unavailable.summary.unprocessedSelectedArchiveCount, 1);
  assert.equal(unavailable.summary.archiveCount, 1);
  assert.equal(unavailable.summary.readerInvocationCount, 1);
  assert.ok(hasCode(unavailable.archives[0], 'PYTHON_RUNTIME_UNAVAILABLE'));
  assert.equal(unavailable.archives.length, 1);
  assert.equal(unavailable.archives[0].archivePath, path.join(next, 'a.zip'));
  assert.equal(unavailable.archives[0].id, 'archive-0001');
  const cli = fileURLToPath(new URL('./cli.mjs', import.meta.url));
  const args = [cli, '--mode', 'corpus', '--log-root', f.root, '--python', python, '--max-archives'];
  const invoke = (...argv) => runFile(process.execPath, [...args, ...argv], { windowsHide: true, timeout: 30000 })
    .then(result => ({ ...result, code: 0 }), error => error);
  const bounded = await invoke('1');
  assert.equal(bounded.code, 10, bounded.stderr);
  assert.deepEqual(JSON.parse(bounded.stdout), result);
  const excess = await invoke('65');
  assert.equal(excess.code, 2, excess.stderr);
  assert.ok(hasCode(JSON.parse(excess.stdout), 'INVALID_OPTIONS'));
  for (const invalid of ['0', '01', '1.5']) {
    const rejected = await invoke(invalid);
    assert.match(rejected.stderr, /INVALID_MAX_ARCHIVES/);
    assert.equal(rejected.stdout, '');
  }
  assert.match((await invoke('1', '--max-archives', '2')).stderr, /DUPLICATE_ARGUMENT:max-archives/);
  const wrongMode = await runFile(process.execPath, [cli, '--mode', 'replay-plan', '--archive', f.archivePath,
    '--max-archives', '1'], { windowsHide: true, timeout: 30000 }).then(() => assert.fail('limit ignored'), error => error);
  assert.match(wrongMode.stderr, /MAX_ARCHIVES_REQUIRES_CORPUS/);
  const scanLimited = await indexLogCorpus(f.root, { ...options, limits: { maxScanEntries: 1 } });
  assert.ok(hasCode(scanLimited, 'SCAN_ENTRY_LIMIT'));
  assert.equal(scanLimited.summary.archiveCount, 0);
  for (const name of ['nested-a', 'nested-b']) fs.mkdirSync(path.join(next, name));
  const depthLimited = await indexLogCorpus(f.root, { ...options, limits: { maxDepth: 1, maxArchives: 1 } });
  assert.equal(depthLimited.status, 'INCOMPLETE');
  assert.deepEqual(depthLimited.diagnostics, [
    { status: 'INCOMPLETE', code: 'SCAN_DEPTH_LIMIT', count: 2 },
    { status: 'INCOMPLETE', code: 'ARCHIVE_COUNT_LIMIT' },
  ]);
  assert.deepEqual(depthLimited.archives, result.archives);

  const shallow = path.join(f.root, 'zz-newest.zip');
  fs.copyFileSync(path.join(next, 'a.zip'), shallow);
  fs.utimesSync(shallow, new Date('2026-10-20T10:00:00Z'), new Date('2026-10-20T10:00:00Z'));
  const openDirectory = fsPromises.opendir;
  const ordered = t.mock.method(fsPromises, 'opendir', async directory => {
    if (directory !== f.root) return openDirectory(directory);
    // Put the old directory first regardless of the file system's enumeration order.
    const entries = fs.readdirSync(directory, { withFileTypes: true });
    return entries.sort((a, b) => a.name.localeCompare(b.name, 'en'));
  });
  try {
    const limited = await indexLogCorpus(f.root, { ...options, limits: { maxScanEntries: 3, maxArchives: 1 } });
    assert.equal(limited.status, 'INCOMPLETE');
    assert.ok(hasCode(limited, 'SCAN_ENTRY_LIMIT'));
    assert.deepEqual(limited.archives.map(archive => archive.archivePath), [shallow]);
  } finally {
    ordered.mock.restore();
  }
});

test('corpus skips a queued directory replaced by a junction before opening it', async t => {
  const f = fixture(t, [{ name: 'sleep-facts.log', data: jsonl(sleep()) }]);
  const parked = path.join(f.root, 'parked');
  const openDirectory = fsPromises.opendir;
  let redirected = false;
  const opens = [];
  const mock = t.mock.method(fsPromises, 'opendir', async directory => {
    opens.push(directory);
    if (directory !== f.root) return openDirectory(directory);
    return (async function* () {
      yield* fs.readdirSync(directory, { withFileTypes: true });
      fs.renameSync(f.dir, parked);
      fs.symlinkSync(parked, f.dir, 'junction');
      redirected = true;
    })();
  });
  try {
    const result = await indexLogCorpus(f.root, options);
    assert.deepEqual(opens, [f.root]);
    assert.equal(result.status, 'INCOMPLETE');
    assert.ok(hasCode(result, 'DIRECTORY_REDIRECTED'));
    assert.deepEqual(result.archives, []);
  } finally {
    mock.mock.restore();
    if (redirected) fs.unlinkSync(f.dir);
  }
});

test('workspace archive admission refuses redirected and off-workspace paths before spawning', {skip:!localWorkspace}, async t => {
  const f = fixture(t, [{ name: 'sleep-facts.log', data: jsonl(sleep()) }]);
  const link = path.join(f.root, 'redirect');
  fs.symlinkSync(f.dir, link, 'junction');
  const mock = t.mock.method(childProcess, 'execFile', () => assert.fail('Invalid path must not spawn the reader'));
  try {
    syncBuiltinESMExports();
    const outside = 'C:/ymcc-test-no-read';
    const root = await indexLogCorpus(outside, options);
    assert.equal(root.status, 'FAIL');
    assert.ok(hasCode(root, 'ROOT_OUTSIDE_WORKSPACE'));
    for (const [archive, code] of [[path.join(outside, 'fixture.zip'), 'ARCHIVE_OUTSIDE_WORKSPACE'],
      [path.join(link, 'fixture.zip'), 'ARCHIVE_PATH_REDIRECTED']]) {
      const plan = await buildLogReplayPlan(archive, options);
      assert.equal(plan.status, 'FAIL');
      assert.ok(hasCode(plan, code));
      assert.deepEqual(plan.events, []);
      assert.equal(plan.sourceArchive, null);
    }
    assert.equal(mock.mock.callCount(), 0);
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
    fs.unlinkSync(link);
  }
});

test('corpus discards an archive updated between discovery and the reader', async t => {
  const f = fixture(t, [{ name: 'sleep-facts.log', data: jsonl(sleep()) }]);
  const updated = zip([{ name: 'sleep-facts.log', data: jsonl(sleep(), sleep()) }]);
  const stat = fsPromises.lstat;
  const launch = childProcess.execFile;
  let archiveStats = 0;
  const beforeRead = t.mock.method(fsPromises, 'lstat', async (file, ...args) => {
    if (file === f.archivePath && ++archiveStats === 2) fs.writeFileSync(file, updated);
    return stat(file, ...args);
  });
  const refuseLaunch = t.mock.method(childProcess, 'execFile', () => assert.fail('Changed archive must not spawn a reader'));
  try {
    syncBuiltinESMExports();
    const result = await indexLogCorpus(f.root, options);
    assert.equal(result.status, 'INCOMPLETE');
    assert.equal(result.summary.selectedArchiveCount, 1);
    assert.equal(result.summary.archiveCount, 1);
    assert.equal(result.summary.readerInvocationCount, 0);
    assert.equal(result.summary.unprocessedSelectedArchiveCount, 0);
    assert.ok(hasCode(result.archives[0], 'ARCHIVE_CHANGED_SINCE_DISCOVERY'));
    assert.equal(result.archives[0].sourceArchive, null);
  } finally {
    beforeRead.mock.restore();
    refuseLaunch.mock.restore();
    syncBuiltinESMExports();
  }

  let launches = 0;
  const mock = t.mock.method(childProcess, 'execFile', (...args) => {
    launches++;
    fs.writeFileSync(f.archivePath, zip([{ name: 'sleep-facts.log', data: jsonl(sleep()) }]));
    return launch(...args);
  });
  try {
    syncBuiltinESMExports();
    const result = await indexLogCorpus(f.root, options);
    assert.equal(launches, 1);
    assert.equal(result.status, 'INCOMPLETE');
    const [archive] = result.archives;
    assert.ok(hasCode(archive, 'ARCHIVE_CHANGED_SINCE_DISCOVERY'));
    assert.equal(archive.sourceArchive, null);
    assert.deepEqual(archive.members, []);
    assert.equal(result.summary.readerInvocationCount, 1);
    assert.equal(result.summary.unprocessedSelectedArchiveCount, 0);
    assert.equal(result.summary.uniqueStableArchiveCount, 0);
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
  const retried = await indexLogCorpus(f.root, options);
  assert.equal(retried.status, 'READY');
  assert.equal(retried.summary.uniqueStableArchiveCount, 1);
});

test('invalid/ZIP64/spoofed central directory is rejected before content reads', async t => {
  const f = fixture(t, [{ name: 'sleep-facts.log' }, { name: 'fan-host.log' }]);
  const valid = fs.readFileSync(f.archivePath);
  for (const bytes of [Buffer.from('not zip'), (() => { const b = Buffer.from(valid); b.writeUInt16LE(65535, b.length - 12); return b; })(),
    (() => { const b = Buffer.from(valid); b.writeUInt16LE(1, b.length - 14); b.writeUInt16LE(1, b.length - 12); return b; })()]) {
    fs.writeFileSync(f.archivePath, bytes);
    const corpus = await indexLogCorpus(f.root, options);
    assert.equal(corpus.status, 'FAIL'); assert.equal(corpus.archives[0].summary.contentBytesRead, 0);
  }
});

test('runtime accepts only admitted absolute executables or the fixed default', async t => {
  const f = fixture(t, [{ name: 'sleep-facts.log', data: jsonl(sleep()) }]);
  for (const pythonPath of ['python.exe', 'C:/Users/fixture/AppData/Local/Microsoft/WindowsApps/python.exe', 'Z:/missing/python.exe']) {
    const p = await buildLogReplayPlan(f.archivePath, { pythonPath });
    assert.equal(p.status, 'BLOCKED'); assert.ok(hasCode(p, 'PYTHON_RUNTIME_UNAVAILABLE'));
  }
  if (localWorkspace) {
    const outside = 'C:/outside-workspace/python.exe';
    const redirected = path.join(f.root, 'python.exe');
    const seen = [];
    const realpath = fsPromises.realpath;
    const mock = t.mock.method(fsPromises, 'realpath', async file => {
      seen.push(file);
      return file === redirected ? outside : realpath(file);
    });
    for (const pythonPath of [outside, redirected]) {
      const plan = await buildLogReplayPlan(f.archivePath, {pythonPath});
      assert.equal(plan.status, 'BLOCKED');
      assert.ok(hasCode(plan, 'PYTHON_RUNTIME_UNAVAILABLE'));
    }
    assert.deepEqual(seen, [redirected]);
    mock.mock.restore();
    const cli = fileURLToPath(new URL('./cli.mjs', import.meta.url));
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== 'YMCC_SIM_PYTHON'));
    const result = await runFile(process.execPath, [cli, '--mode', 'corpus', '--log-root', f.dir, '--stdout-only'], {
      env:{...env, YMCC_SIM_PYTHON:outside}, windowsHide:true, timeout:30000,
    }).then(() => assert.fail('off-workspace runtime was accepted'), error => error);
    assert.equal(result.code, 10);
    assert.ok(hasCode(JSON.parse(result.stdout).archives[0], 'PYTHON_RUNTIME_UNAVAILABLE'));
  }
  for (const invalid of [{ domains: ['SECRET-DOMAIN'] }, { limits: { maxEvents: 20001 } }, { limits: [] }]) {
    const p = await buildLogReplayPlan(f.archivePath, { ...options, ...invalid });
    assert.equal(p.status, 'FAIL'); assert.ok(hasCode(p, 'INVALID_OPTIONS'));
  }
});

test('Windows stat/fstat ctime disagreement is harmless; changed mtime invalidates identity', async t => {
  const f = fixture(t, [{ name: 'sleep-facts.log', data: jsonl(sleep()) }]);
  const script = `import json,os,runpy,sys,types
m=runpy.run_path(sys.argv[1],run_name="fixture_reader")
a=types.SimpleNamespace(st_dev=1,st_ino=2,st_size=3,st_mtime_ns=4,st_ctime_ns=5)
b=types.SimpleNamespace(st_dev=1,st_ino=2,st_size=3,st_mtime_ns=4,st_ctime_ns=999)
assert m["snapshot_signature"](a)==m["snapshot_signature"](b)
b.st_mtime_ns=6
assert m["snapshot_signature"](a)!=m["snapshot_signature"](b)
Reader=m["Reader"]; original=Reader.fingerprint
def changed(self,stream,initial):
 original(self,stream,initial)
 os.utime(sys.argv[2],ns=(initial.st_atime_ns,initial.st_mtime_ns+1000000000))
Reader.fingerprint=changed
print(json.dumps(Reader(m["CAPS"],[]).run(sys.argv[2],"replay")))`;
  const { stdout } = await runFile(python, ['-I', '-B', '-c', script, reader, f.archivePath], { windowsHide: true, shell: false, timeout: 10000 });
  const p = JSON.parse(stdout);
  assert.equal(p.status, 'INCOMPLETE'); assert.ok(hasCode(p, 'ARCHIVE_CHANGED'));
  assert.equal(p.sourceArchive.stable, false); assert.equal(p.sourceArchive.sha256, null);
  assert.deepEqual(p.events, []);
});


test('only a complete literal unavailable handshake recommends the reviewed fan gate recipe', async t => {
  const evidence = { hostMode: 'real-hc-unavailable', hardwareCapable: false, hardwareWritesEnabled: false, hardwareWritesObserved: false };
  const f = fixture(t, [{ name: 'fan-host.jsonl', data: jsonl(
    fan({ eventName: 'startup.handshake', details: evidence }),
    fan({ eventName: 'startup.handshake', details: { ...evidence, hardwareCapable: true } }),
    fan({ eventName: 'listener.ready', details: evidence })) }]);
  const p = await buildLogReplayPlan(f.archivePath, { ...options, domains: ['fan'] });
  assert.equal(p.status, 'READY'); assert.deepEqual(p.recommendedAdapterIds, ['fan.hc-init-unavailable']);
  assert.equal(p.events[0].hostMode, 'real-hc-unavailable');
  assert.equal(p.events[0].errorCode, undefined);
  assert.deepEqual(p.adapterRecommendations[0].evidenceEventIds, [p.events[0].id]);
  assert.equal(p.adapterRecommendations[0].mappedErrorCode, 'FAN_DEVICE_GATE_DENIED');
  assert.equal(p.adapterRecommendations[0].mappedErrorCodeProvenance, 'source-mapped-not-archive-literal');
  assert.equal(p.adapterRecommendations[0].rootCauseProven, false);
  assert.equal(p.permissions.hardwareWrite, false);
});

test('partial, cross-record, string booleans and generic fan errors cannot recommend a gate recipe', async t => {
  const f = fixture(t, [{ name: 'fan-host.jsonl', data: jsonl(
    fan({ eventName: 'startup.handshake', details: { hostMode: 'real-hc-unavailable', hardwareCapable: false } }),
    fan({ eventName: 'startup.handshake', details: { hardwareWritesEnabled: false, hardwareWritesObserved: false } }),
    fan({ eventName: 'startup.handshake', details: { hostMode: 'real-hc-unavailable', hardwareCapable: 'false', hardwareWritesEnabled: false, hardwareWritesObserved: false } }),
    fan({ details: { hostMode: 'real-hc-unavailable', hardwareCapable: false, hardwareWritesEnabled: false, hardwareWritesObserved: false } })) }]);
  const p = await buildLogReplayPlan(f.archivePath, options);
  assert.equal(p.status, 'INCOMPLETE'); assert.deepEqual(p.recommendedAdapterIds, []);
  assert.deepEqual(p.adapterRecommendations, []);
});


test('an exact event/read/line budget at EOF is a complete member', async t => {
  for (const data of [jsonl(sleep()), jsonl(sleep()).trimEnd()]) {
    const f = fixture(t, [{ name: 'sleep-facts.log', data }]);
    const bytes = Buffer.byteLength(data);
    const p = await buildLogReplayPlan(f.archivePath, { ...options, limits: { maxEvents: 1, maxLinesPerMember: 1, maxMemberReadBytes: bytes, maxTotalReadBytes: bytes } });
    assert.equal(p.status, 'READY'); assert.equal(p.summary.completeMemberCount, 1);
    assert.equal(p.members[0].integrity, 'CRC_VERIFIED');
    assert.equal(p.summary.contentBytesRead, bytes);
    assert.equal(p.summary.memberBytesFetched, bytes);
    assert.equal(p.events.length, 1);
  }
});

test('OEM observations preserve literal booleans and settled phase without granting write authority', async t => {
  const details = { phase: 'settled-1500ms', origin: 'wmi-click', sourceGeneration: 2, code: 41, sequence: 3,
    actionDispatchAccepted: true, defaultActionSuppressionVerified: false, hardwareWriteIssued: false, readOnly: true,
    configured: true, requestPowerGeneration: 1, secretToken: 'NEVER_RETURN', officialStack: { secret: 'NEVER_RETURN' } };
  const f = fixture(t, [{ name: 'native-lifecycle.log', data: jsonl({time: stamp, event: 'msi-oem-suppression-observation', details}) }]);
  const p = await buildLogReplayPlan(f.archivePath, {...options, domains: ['input']});
  assert.equal(p.status, 'READY'); assert.equal(p.events.length, 1);
  const e = p.events[0];
  assert.equal(e.phase, 'settled-1500ms'); assert.equal(e.origin, 'wmi-click');
  assert.equal(e.actionDispatchAccepted, true); assert.equal(e.defaultActionSuppressionVerified, false);
  assert.equal(e.hardwareWriteIssued, false); assert.equal(e.requestPowerGeneration, 1);
  assert.equal(e.signalPolicy, 'diagnostic-observation-only');
  assert.equal(p.permissions.hardwareWrite, false); assert.deepEqual(p.recommendedAdapterIds, []);
  assert(!JSON.stringify(p).includes('NEVER_RETURN'));
});

test('producer-specific fields never coerce strings to proof or leak into unrelated events', async t => {
  const f = fixture(t, [{ name: 'native-lifecycle.log', data: jsonl(
    {time: stamp, event: 'msi-oem-suppression-observation', details: {phase: 'immediate', actionDispatchAccepted: 'true', hardwareWriteIssued: 1, sequence: true}},
    {time: stamp, event: 'oem-producer-edge', details: {actionDispatchAccepted: true, hardwareWriteIssued: true}}) }]);
  const p = await buildLogReplayPlan(f.archivePath, {...options, domains: ['input']});
  assert.equal(p.status, 'INCOMPLETE'); assert(hasCode(p, 'FIELD_UNSUPPORTED'));
  for(const e of p.events) { assert.equal(e.actionDispatchAccepted, undefined); assert.equal(e.hardwareWriteIssued, undefined); }
  assert.equal(p.events[0].sequence, undefined);
});

test('config and DirectInput observations retain separate success and bounded-backoff fields', async t => {
  const f = fixture(t, [{ name: 'native-lifecycle.log', data: jsonl(
    {time: stamp, event: 'msi-claw-gamepad-mode', details: {phase: 'config-returned', modeWrite: false, externalInputBlocked: 'unverified', virtualTargetCreated: false}},
    {time: stamp, event: 'msi-dinput-open-failed', details: {openAttempts: 2, episodeOpens: 2, episodeBudget: 12, bindCount: 0, nextBackoffMs: 240000}}) }]);
  const p = await buildLogReplayPlan(f.archivePath, {...options, domains: ['input']});
  assert.equal(p.status, 'READY'); const [config, retry] = p.events;
  assert.equal(config.modeWrite, false); assert.equal(config.externalInputBlocked, 'unverified'); assert.equal(config.virtualTargetCreated, false);
  assert.equal(retry.nextBackoffMs, 240000); assert.equal(retry.episodeBudget, 12); assert.equal(retry.bindCount, 0);
  assert.equal(p.summary.executed, false);
});

test('actual native top-level producer fields survive; conflicting nested detail is never combined', async t => {
  const f = fixture(t, [{ name: 'native-lifecycle.log', data: jsonl(
    {time: stamp, event: 'msi-oem-suppression-observation', phase: 'immediate', code: 41, actionDispatchAccepted: true,
      defaultActionSuppressionVerified: false, hardwareWriteIssued: false, details: {defaultActionSuppressionVerified: true, readOnly: true}},
    {time: stamp, event: 'msi-dinput-open-failed', openAttempts: 2, episodeBudget: 12, bindCount: 0, nextBackoffMs: 240000}) }]);
  const p = await buildLogReplayPlan(f.archivePath, {...options, domains: ['input']});
  assert.equal(p.status, 'READY'); const [oem, backoff] = p.events;
  assert.equal(oem.signalFieldContainer, 'record'); assert.equal(oem.actionDispatchAccepted, true);
  assert.equal(oem.defaultActionSuppressionVerified, false); assert.equal(oem.hardwareWriteIssued, false);
  assert.equal(oem.readOnly, undefined); assert.equal(backoff.nextBackoffMs, 240000);
});

test('all known Host handshake modes preserve literal protocol and receipt fields, including retained fault debt',async t=>{
  const reason='InvalidOperationException: Fan Host 会话令牌 ACL 不允许私有能力使用';
  const unavailable={hostMode:'real-hc-unavailable',ok:true,supported:false,hardwareCapable:false,hardwareWritesEnabled:false,hardwareWritesObserved:false};
  const reported=(details, schemaVersion=2)=>fan({eventName:'startup.handshake',schemaVersion,details});
  const f=fixture(t,[{name:'fan-host.jsonl',data:jsonl(
    fan({eventName:'startup.handshake',details:{hostMode:'real-hc-authorized',ok:true,supported:true,protocolVersion:2,hardwareCapable:true,fanRoute:'GenericDuty',fanRouteWriteReady:true}}),
    fan({eventName:'startup.handshake',details:{hostMode:'real-hc-fault-locked',ok:false,supported:false,protocolVersion:2,hardwareCapable:false,hardwareWritesEnabled:true,hardwareWritesObserved:true,fanRoute:null}}),
    reported({...unavailable,reason}))},
    {name:'host/yeman-fan-host-runtime.log',data:jsonl(
      reported({...unavailable,reason}), reported({...unavailable,reason:`System.${reason}`}),
      reported({...unavailable,reason:`${reason} NEVER_RETURN`}), reported({...unavailable,reason,supported:true}),
      reported({...unavailable,reason,hardwareWritesObserved:true}), reported({...unavailable,reason},'2'))}]);
  const p=await buildLogReplayPlan(f.archivePath,{...options,domains:['fan']});assert.equal(p.status,'READY');
  const[ready,debt]=p.events;assert.equal(ready.supported,true);assert.equal(ready.fanRoute,'GenericDuty');assert.equal(ready.protocolVersion,2);
  assert.equal(debt.hostMode,'real-hc-fault-locked');assert.equal(debt.hardwareCapable,false);assert.equal(debt.hardwareWritesObserved,true);assert.equal(debt.ok,false);assert.equal(debt.fanRoute,null);
  assert.deepEqual(p.recommendedAdapterIds,['fan.hc-init-unavailable']);
  assert.equal(p.adapterRecommendations[0].rootCauseProven,false);
  assert.deepEqual(p.events.filter(row=>row.startupRefusalCategory!==undefined).map(row=>[row.memberId,row.line,row.startupRefusalCategory]),
    [['member-0002',1,'reported-session-token-acl-refusal'],['member-0002',2,'reported-session-token-acl-refusal']]);
  assert.doesNotMatch(JSON.stringify(p),/InvalidOperationException|NEVER_RETURN/);
});

const gpuCapability = (extra = {}) => ({time:stamp,event:'machine-capability',schema:1,capability:'gpu.dedicatedMemory',ok:true,available:true,status:'available',provider:'rog-apu',verification:'verified',capacityRead:true,dedicatedBytes:4294967296,selected:'mib:4096',options:[{id:'auto',raw:0,capacityMiB:null,removeOverride:false},{id:'mib:4096',raw:260,capacityMiB:4096,removeOverride:false}],...extra});
test('actual flattened GPU capability producer routes only reviewed scalars and registered workflow',async t=>{
 const f=fixture(t,[{name:'native-lifecycle.log',data:jsonl(gpuCapability({pnpId:'NEVER_RETURN',driverVersion:'NEVER_RETURN',processor:'NEVER_RETURN',reason:'NEVER_RETURN',bootId:'NEVER_RETURN',readDiagnostics:{secret:'NEVER_RETURN'},options:[{id:'auto',raw:0,capacityMiB:null,removeOverride:false,secret:'NEVER_RETURN'},{id:'mib:4096',raw:260,capacityMiB:4096,removeOverride:false}]}))}]);
 const p=await buildLogReplayPlan(f.archivePath,{...options,domains:['performance']});assert.equal(p.status,'READY');assert.equal(p.events.length,1);const e=p.events[0];assert.equal(e.domain,'performance');assert.equal(e.provider,'rog-apu');assert.equal(e.dedicatedBytes,4294967296);assert.equal(e.options.length,2);assert.equal(e.options[0].secret,undefined);assert.doesNotMatch(JSON.stringify(p),/NEVER_RETURN/);assert.deepEqual(p.recommendedAdapterIds,['performance.gpu-dedicated-memory-workflow']);assert.equal(p.adapterRecommendations[0].rootCauseProven,false);assert.equal(p.permissions.hardwareWrite,false);
});
test('GPU domain selection shares native producer but never leaks or mixes other capability/record fields',async t=>{
 const f=fixture(t,[{name:'native-lifecycle.log',data:jsonl({time:stamp,event:'oem-producer-edge'},gpuCapability({details:{provider:'rog-vram',verification:'not_effective'}}),{time:stamp,event:'machine-capability',capability:'other.capability',provider:'rog-apu'})}]);
 const p=await buildLogReplayPlan(f.archivePath,{...options,domains:['performance']});assert.equal(p.status,'READY');assert.equal(p.events.length,1);assert.equal(p.events[0].provider,'rog-apu');assert.equal(p.events[0].verification,'verified');
 const inputOnly=await buildLogReplayPlan(f.archivePath,{...options,domains:['input']});assert(inputOnly.events.every(e=>e.domain==='input'));assert.equal(inputOnly.recommendedAdapterIds.length,0);
});
test('GPU whitelist rejects coercion/array enums, unknown option IDs and partially invalid options as a whole',async t=>{
 const f=fixture(t,[{name:'native-lifecycle.log',data:jsonl(gpuCapability({provider:['rog-apu'],verification:['verified'],dedicatedBytes:'4294967296',capacityRead:1,selected:'NEVER_RETURN',options:[{id:'auto',raw:0,capacityMiB:null,removeOverride:false},{id:'NEVER_RETURN',raw:1,capacityMiB:1,removeOverride:false}]}))}]);
 const p=await buildLogReplayPlan(f.archivePath,{...options,domains:['performance']});assert.equal(p.status,'INCOMPLETE');const e=p.events[0];for(const key of ['provider','verification','dedicatedBytes','capacityRead','selected','options'])assert.equal(e[key],undefined);assert.doesNotMatch(JSON.stringify(p),/NEVER_RETURN/);assert(hasCode(p,'FIELD_UNSUPPORTED'));
});
test('GPU options never accept duplicate ids, boolean numeric capacities or missing capacity field',async t=>{
 for(const invalid of [[{id:'auto',raw:0,capacityMiB:null,removeOverride:false},{id:'auto',raw:1,capacityMiB:1,removeOverride:false}],[{id:'auto',raw:false,capacityMiB:null,removeOverride:false},{id:'mib:4',raw:4,capacityMiB:4,removeOverride:false}],[{id:'auto',raw:0,removeOverride:false},{id:'mib:4',raw:4,capacityMiB:4,removeOverride:false}]]){
  const f=fixture(t,[{name:'native-lifecycle.log',data:jsonl(gpuCapability({options:invalid}))}]);const p=await buildLogReplayPlan(f.archivePath,{...options,domains:['performance']});assert.equal(p.status,'INCOMPLETE');assert.equal(p.events[0].options,undefined);
 }
});

test('dense input cannot starve GPU observations inside the same native log member',async t=>{
 const f=fixture(t,[{name:'native-lifecycle.log',data:jsonl(...Array.from({length:20},()=>({time:stamp,event:'input-host-started'})),gpuCapability())}]);const p=await buildLogReplayPlan(f.archivePath,{...options,domains:['input','performance'],limits:{maxEvents:4}});assert.equal(p.status,'INCOMPLETE');assert.deepEqual(p.events.map(e=>e.domain),['input','input','performance']);assert(hasCode(p,'MEMBER_EVENT_BUDGET'));assert.equal(p.summary.completeMemberCount,1);
});

test('real signal-check CLI consumes filtered GPU archive values without granting hardware/save or complete acceptance',async t=>{
 const f=fixture(t,[{name:'native-lifecycle.log',data:jsonl(gpuCapability({pnpId:'NEVER_RETURN',bootId:'NEVER_RETURN'}))}]);
 const cli=fileURLToPath(new URL('./cli.mjs',import.meta.url)),out=path.join(f.root,'cli-evidence');const called=await runFile(process.execPath,[cli,'--mode','signal-check','--domain','performance','--archive',f.archivePath,'--python',python,'--out-dir',out],{windowsHide:true,timeout:30000,maxBuffer:1024*1024}).then(value=>({...value,code:0}),error=>({code:error.code,stdout:error.stdout,stderr:error.stderr}));
 assert.equal(called.code,10,called.stderr);const resultPath=called.stdout.match(/^RESULT (.+)$/m)?.[1].trim();assert(resultPath);const r=JSON.parse(fs.readFileSync(resultPath));assert.equal(r.status,'INCOMPLETE');assert.equal(r.sourceArchive.stable,true);assert.equal(r.results[0].result.summary.actualMemoryReads,1);assert.equal(r.results[0].result.summary.parsedPresentation,1);assert.equal(r.results[0].result.evidence[0].state.status,'已生效');assert.equal(r.results[0].result.evidence[0].feedback.bindingVerified,false);assert.equal(r.results[0].result.evidence[0].feedback.saveInvoked,false);assert.equal(r.fullProductAcceptance,false);assert.doesNotMatch(JSON.stringify(r),/NEVER_RETURN/);
});

// Ordinary fan-api ZIP input: producer payloads come from the unchanged product
// fixture. The synthetic native envelope is not native/handheld execution.
let actualFanApiProducer;
async function producerRecords() {
 if(!actualFanApiProducer)actualFanApiProducer=(await import('./fan-api-log-consumer/fixture.mjs')).generateFanApiFixture();
 return structuredClone((await actualFanApiProducer).records);
}
const nativeFanEnvelope=records=>records.map(row=>({time:new Date(Date.parse(stamp)+row.atMs).toISOString(),event:row.event,details:row.details}));
async function fanApiArchive(t,change=x=>x) {
 const records=change(await producerRecords());
 const f=fixture(t,[{name:'logs/fan-api.log',data:jsonl(...nativeFanEnvelope(records))}]);
 return {...f,records,plan:await buildLogReplayPlan(f.archivePath,{...options,domains:['fan']})};
}
test('ordinary fan-api ZIP connects actual schema2 projections with separate archive/reconstructed identities',async t=>{
 const f=await fanApiArchive(t),p=f.plan;
 assert.equal(p.status,'READY',JSON.stringify(p.diagnostics));
 assert.equal(p.members[0].format,'fan-api');assert.equal(p.members[0].integrity,'CRC_VERIFIED');
 assert.deepEqual(p.events.map(row=>row.event),['startup.handshake','api.transport-failure']);
 assert(p.events.every(row=>row.memberId==='member-0001'&&row.provenance==='source-derived-fixture'&&row.sourceProjection==='ordinary-log-allowlisted-record'));
 assert.deepEqual(p.events.map(row=>row.line),[1,2]);
 assert.deepEqual(p.sourceHashes.map(row=>row.path),[
  'tools/ymcc_sim/global/log-corpus.mjs','tools/ymcc_sim/global/log-zip-reader.py',
  'tools/ymcc_sim/global/fan-api-corpus.mjs','tools/ymcc_sim/global/fan-api-log-consumer/normalize.mjs',
  'tools/boot_modes_fixture/harness.mjs',
 ]);
 assert.equal(p.fanApiIngestion.originalArchiveIdentity.sha256,createHash('sha256').update(fs.readFileSync(f.archivePath)).digest('hex'));
 assert.notEqual(p.fanApiIngestion.batches[0].projectedArrayIdentity.sha256,p.sourceArchive.sha256);
 assert.equal(p.fanApiIngestion.originalMemberByteHashesAvailable,false);
 assert.equal(p.fanApiIngestion.originalUserIntentEstablished,false);
 const mixed=fixture(t,[{name:'sleep-facts.log',data:jsonl(sleep())},
   {name:'fan-api.log',data:jsonl(...nativeFanEnvelope(f.records))},
   {name:'fan-host.jsonl',data:jsonl(fan())}]);
 const combined=await buildLogReplayPlan(mixed.archivePath,{...options,domains:['sleep','fan']});
 assert.equal(combined.status,'READY',JSON.stringify(combined.diagnostics));
 assert.deepEqual(combined.events.map(row=>row.id),['member-0001:1','member-0002:1','member-0002:2','member-0003:1']);
 assert.deepEqual(combined.events.filter(row=>row.memberId==='member-0002').map(row=>row.event),p.events.map(row=>row.event));
 const readFile=fsPromises.readFile;
 for(const [stage,code] of [['before','INGESTION_SOURCE_UNAVAILABLE_BEFORE_READ'],
   ['after','INGESTION_SOURCE_UNAVAILABLE_AFTER_READ'],['changed','INGESTION_SOURCE_CHANGED_DURING_READ']]) {
  let reads=0;
  const source=t.mock.method(fsPromises,'readFile',async (file,...args)=>{
   if(file instanceof URL && file.pathname.endsWith('/fan-api-corpus.mjs')) {
    if(++reads===(stage==='before'?1:2)) {
     if(stage==='changed')return Buffer.from('DIFFERENT_SOURCE');
     throw Object.assign(Error('NEVER_RETURN_SOURCE_DETAIL'),{code:'EACCES'});
    }
   }
   return readFile(file,...args);
  });
  try {
   const failed=await buildLogReplayPlan(mixed.archivePath,{...options,domains:['sleep','fan']});
   assert.equal(failed.status,'FAIL');
   assert.ok(hasCode(failed,code));
   assert.equal(failed.sourceArchive?.stable,stage==='before'?undefined:true);
   assert.equal(failed.fanApiIngestion,undefined);
   assert.deepEqual(failed.events,[]);
   assert.deepEqual(failed.scenarios,[]);
   assert.deepEqual(failed.recommendedAdapterIds,[]);
   assert.doesNotMatch(JSON.stringify(failed),/NEVER_RETURN_SOURCE_DETAIL/);
  } finally {
   source.mock.restore();
  }
 }
});
test('ordinary fan-api projections execute the existing actual fan lifecycle and keep 12029 rejected without control writes',async t=>{
 const {replaySignals}=await import('./signal-replay.mjs'),f=await fanApiArchive(t);
 const r=await replaySignals({repoRoot:process.cwd(),plan:f.plan,domains:['fan']});
 assert.equal(r.status,'PASS',JSON.stringify(r.diagnostics));
 assert.equal(r.results[0].result.summary.curveWrites,0);assert.equal(r.results[0].result.summary.explicitRequests,0);
 assert.equal(r.hardwareValidated,false);assert.deepEqual(r.planSourceHashes,f.plan.sourceHashes);
 assert(r.results[0].result.evidence.some(row=>row.feedback.status==='rejected'));
});
test('ordinary fan-api ZIP keeps the retained timeline span gate before any consumer',async t=>{
 const {FAN_API_LOG_LIMITS}=await import('./fan-api-log-consumer/normalize.mjs');
 const {replaySignals}=await import('./signal-replay.mjs');
 const f=await fanApiArchive(t,records=>{
  records[1].atMs=records[0].atMs+FAN_API_LOG_LIMITS.maxSpanMs;
  return records;
 });
 assert.equal(f.plan.status,'READY',JSON.stringify(f.plan.diagnostics));
 assert.deepEqual(f.plan.events.map(row=>row.atMs),[0,FAN_API_LOG_LIMITS.maxSpanMs]);
 f.records[1].atMs++;
 f.records.push({...f.records[1],atMs:f.records[1].atMs+1});
 const host=fan({eventName:'startup.handshake',schemaVersion:2,details:{hostMode:'real-hc-unavailable',
   ok:true,supported:false,hardwareCapable:false,hardwareWritesEnabled:false,hardwareWritesObserved:false,
   reason:'InvalidOperationException: Fan Host \u4f1a\u8bdd\u4ee4\u724c ACL \u4e0d\u5141\u8bb8\u79c1\u6709\u80fd\u529b\u4f7f\u7528'}});
 const panel={time:stamp,event:'steam-mode-read',diagnosticSchema:2,modeReadPath:'live-path',launchMode:'bigpicture',
   modeKnown:true,modeRunning:true,modeIdentityConfirmed:true,deckyQamPanelState:'native-ready-commit'};
 fs.writeFileSync(f.archivePath,zip([{name:'logs/fan-api.log',data:jsonl(...nativeFanEnvelope(f.records))},
   {name:'logs/yeman-fan-host-runtime.log',data:jsonl(host)+'\n\n'},
   {name:'decky-sidebar.log',data:jsonl(panel)+'\n\n'}]));
 const rejected=await buildLogReplayPlan(f.archivePath,{...options,domains:['fan','input']});
 assert.equal(rejected.status,'FAIL');
 assert.deepEqual(rejected.diagnostics.filter(row=>row.code==='FAN_API_TIME_SPAN_BUDGET_EXCEEDED'),[
   {status:'FAIL',code:'FAN_API_TIME_SPAN_BUDGET_EXCEEDED',memberId:'member-0001',count:2,firstLine:2},
 ]);
 assert.deepEqual(rejected.fanApiIngestion.batches[0].diagnostics.filter(row=>row.code==='TIME_SPAN_BUDGET_EXCEEDED')
   .map(row=>row.recordIndex),[2,3]);
 assert.deepEqual(rejected.events,[]);
 assert.deepEqual(rejected.scenarios,[]);
 assert.deepEqual(rejected.recommendedAdapterIds,[]);
 assert.deepEqual(rejected.summary.fanHostStartupEvidence,{
   scope:'projected-rows-from-crc-verified-members-only',reportedSessionAclRefusalRows:1,
 });
 assert.deepEqual(rejected.summary.deckyPanelRows,{
   scope:'projected-rows-from-crc-verified-members-only',exportWriterAttribution:'not-evaluated',
   liveBigPicture:{unobserved:0,committed:0,'native-ready-commit':1},unqualified:0,
 });
 assert.doesNotMatch(JSON.stringify(rejected),/InvalidOperationException/);
 const partial=await buildLogReplayPlan(f.archivePath,{...options,domains:['fan','input'],limits:{maxLinesPerMember:2}});
 assert.equal(partial.members[1].integrity,'PARTIAL_UNVERIFIED');
 assert.equal(partial.summary.fanHostStartupEvidence,undefined);
 assert.equal(partial.members[2].integrity,'PARTIAL_UNVERIFIED');
 assert.equal(partial.summary.deckyPanelRows,undefined);
 let calls=0;
 const result=await replaySignals({repoRoot:process.cwd(),plan:rejected,domains:['fan'],loadConsumer:()=>{calls++;}});
 assert.equal(result.status,'BLOCKED');
 assert.equal(calls,0);
});
for(const schema of [1,undefined])test('ordinary ZIP rejects unsupported/missing fan-api schema '+schema+' before any consumer',async t=>{
 const f=await fanApiArchive(t,records=>{if(schema===undefined)delete records[0].details.observationSchemaVersion;else records[0].details.observationSchemaVersion=schema;return records;});
 assert.equal(f.plan.status,'INCOMPLETE');assert.deepEqual(f.plan.events,[]);
 const {replaySignals}=await import('./signal-replay.mjs');let calls=0;
 const result=await replaySignals({repoRoot:process.cwd(),plan:f.plan,domains:['fan'],loadConsumer:()=>{calls++;}});
 assert.equal(calls,0);assert.equal(result.status,'BLOCKED');
});
test('ordinary ZIP retains root response contradiction as rejection and erases the entire rejected batch',async t=>{
 const f=await fanApiArchive(t,records=>{records[0].details.receipt.ok=false;records[0].details.ok=false;return records;});
 assert.equal(f.plan.status,'FAIL');assert.deepEqual(f.plan.events,[]);
 assert(hasCode(f.plan,'FAN_API_ROOT_RECEIPT_RESPONSE_CONTRADICTION'));
});
test('ordinary ZIP request-failure never becomes a transport error based on its text',async t=>{
 const f=await fanApiArchive(t,records=>{records[1].event='api.request-failure';return records;});
 assert.equal(f.plan.status,'INCOMPLETE');assert.deepEqual(f.plan.events.map(row=>row.event),['startup.handshake']);
 assert(hasCode(f.plan,'FAN_API_RESPONSE_REQUEST_FAILURE_NOT_TRANSPORT'));
});
test('ordinary fan-api ZIP drops unknown free text, credentials, paths, IDs and unsupported endpoints',async t=>{
 const f=await fanApiArchive(t,records=>{for(const row of records){row.details.session='NEVER_RETURN_SESSION';row.details.pathHint='NEVER_RETURN_PATH';row.details.credential='NEVER_RETURN_KEY';}
 records[1].details.error='NEVER_RETURN_ERROR';return records;});
 assert.equal(f.plan.status,'INCOMPLETE');assert.doesNotMatch(JSON.stringify(f.plan),/NEVER_RETURN/);
 assert.deepEqual(f.plan.events.map(row=>row.event),['startup.handshake']);
});
test('ordinary fan-api private device identity cannot be silently discarded to approve a profile-class claim',async t=>{
 const f=await fanApiArchive(t,records=>{records[0].details.response.deviceClass='HandheldCompanion.Devices.GPDWin5';records[0].details.response.deviceIdentity={serial:'NEVER_RETURN'};return records;});
 assert.equal(f.plan.status,'INCOMPLETE');assert(hasCode(f.plan,'FAN_API_PRIVATE_IDENTITY_NOT_REPLAYABLE'));
 assert.doesNotMatch(JSON.stringify(f.plan),/NEVER_RETURN/);assert(!f.plan.events.some(row=>row.event==='startup.handshake'));
});
test('ordinary fan-api duplicate JSON key stays a ZIP failure rather than a normalized successful record',async t=>{
 const records=nativeFanEnvelope(await producerRecords()),first=JSON.stringify(records[0]).replace('"details":{','"details":{"observationSchemaVersion":1,');
 const f=fixture(t,[{name:'fan-api.log',data:first+'\n'}]),p=await buildLogReplayPlan(f.archivePath,{...options,domains:['fan']});
 assert.equal(p.status,'FAIL');assert(hasCode(p,'DUPLICATE_JSON_KEY'));assert.deepEqual(p.events,[]);
});
test('ordinary fan-api source-line time reversal is rejected rather than sorted into a valid timeline',async t=>{
 const f=await fanApiArchive(t,records=>{records[0].atMs=1000;records[1].atMs=0;return records;});
 assert.equal(f.plan.status,'FAIL');assert(hasCode(f.plan,'TIME_ORDER_UNSUPPORTED'));assert.deepEqual(f.plan.events,[]);
});
test('ordinary fan-api schema wrong boolean type is not coerced into a successful receipt',async t=>{
 const f=await fanApiArchive(t,records=>{records[0].details.receipt.ok='false';return records;});
 assert.equal(f.plan.status,'FAIL');assert.deepEqual(f.plan.events,[]);
});
test('compact fan heartbeat receipts are counted without becoming replay events',async t=>{
 const requestId='0123456789abcdef0123456789abcdef';
 const compact={event:'api.response',time:stamp,details:{method:'POST',path:'/api/heartbeat',observationSchemaVersion:2,
  heartbeatReceiptSchema:2,requestId,generation:1,durationMs:4}};
 const variant=details=>({...compact,details:{...compact.details,...details}});
 const rows=[compact,variant({heartbeatReceiptSchema:3}),variant({heartbeatReceiptSchema:2.5}),
  variant({requestId:requestId.toUpperCase()}),variant({status:200}),variant({receipt:{ok:true}}),
  variant({errorCode:null}),variant({responseReceived:false}),variant({method:'GET'}),variant({path:'/api/state'})];
 const f=fixture(t,[{name:'fan-api.log',data:jsonl(...rows)}]);
 const read=limits=>buildLogReplayPlan(f.archivePath,{...options,domains:['fan'],limits});
 const present=await read();
 assert.equal(present.status,'INCOMPLETE');
 assert.deepEqual(present.summary.fanHeartbeatReceipts,{scope:'diagnostic-rows-from-crc-verified-members-only',
  selectedFanApiMembers:1,crcVerifiedFanApiMembers:1,unverifiedFanApiMembers:0,
  compactSchema2Rows:1,exportWriterAttribution:'not-evaluated'});
 assert.deepEqual(present.events,[]);
 assert.deepEqual(present.scenarios,[]);
 assert.deepEqual(present.recommendedAdapterIds,[]);
 assert.equal(JSON.stringify(present).includes(requestId),false);
 const partial=await read({maxLinesPerMember:1});
 assert.equal(partial.members[0].integrity,'PARTIAL_UNVERIFIED');
 assert.deepEqual(partial.summary.fanHeartbeatReceipts,{...present.summary.fanHeartbeatReceipts,
  crcVerifiedFanApiMembers:0,unverifiedFanApiMembers:1,compactSchema2Rows:null});
 fs.writeFileSync(f.archivePath,zip([{name:'fan-api.log',data:jsonl(...rows.slice(1))}]));
 const verifiedZero=await read();
 assert.deepEqual(verifiedZero.summary.fanHeartbeatReceipts,{...present.summary.fanHeartbeatReceipts,compactSchema2Rows:0});
 const excluded=await buildLogReplayPlan(f.archivePath,{...options,domains:['input']});
 assert.equal(excluded.summary.fanHeartbeatReceipts,undefined);
 fs.writeFileSync(f.archivePath,zip([{name:'fan-api.log',data:jsonl(...rows),crc:123}]));
 const corrupt=await read();
 assert.equal(corrupt.status,'FAIL');
 assert.equal(corrupt.summary.fanHeartbeatReceipts,undefined);
});
test('ordinary fan-api malformed CRC cannot contribute projected events',async t=>{
 const records=nativeFanEnvelope(await producerRecords());const f=fixture(t,[{name:'fan-api.log',data:jsonl(...records),crc:123}]);
 const p=await buildLogReplayPlan(f.archivePath,{...options,domains:['fan']});assert.equal(p.status,'FAIL');assert.deepEqual(p.events,[]);
});
test('actual signal-check CLI executes the ordinary schema2 ZIP ingestion and original software consumer',async t=>{
 const f=await fanApiArchive(t),out=path.join(f.root,'fan-cli-evidence'),cli=fileURLToPath(new URL('./cli.mjs',import.meta.url));
 const called=await runFile(process.execPath,[cli,'--mode','signal-check','--domain','fan','--archive',f.archivePath,'--python',python,'--out-dir',out],{windowsHide:true,timeout:30000,maxBuffer:1024*1024}).then(value=>({...value,code:0}),error=>({code:error.code,stdout:error.stdout,stderr:error.stderr}));
 assert.equal(called.code,0,called.stderr);const file=called.stdout.match(/^RESULT (.+)$/m)?.[1].trim();assert(file);
 const r=JSON.parse(fs.readFileSync(file,'utf8'));assert.equal(r.status,'PASS');assert.equal(r.results[0].result.summary.curveWrites,0);assert.equal(r.fullProductAcceptance,false);
 const plan = fs.readFileSync(path.join(path.dirname(file), 'log-replay-plan.json'));
 assert.deepEqual(r.planReference, { path: 'log-replay-plan.json', jsonPointer: '', bytes: plan.length,
   sha256: createHash('sha256').update(plan).digest('hex') });
 assert.deepEqual(JSON.parse(plan).sourceArchive, r.sourceArchive);
 assert.deepEqual(fs.readdirSync(path.dirname(file)).sort(), ['log-replay-plan.json', 'signal-result.json']);
});

test('unreviewed profile class is omitted without claiming a model while generic handshake software remains consumable',async t=>{
 const f=await fanApiArchive(t,records=>{records[0].details.response.deviceClass='NEVER_RETURN_PRIVATE_CLASS';return records;});
 assert.equal(f.plan.status,'READY');assert.equal(f.plan.fanApiIngestion.modelIdentityEstablished,false);
 assert.equal(f.plan.events[0].deviceClass,undefined);assert.doesNotMatch(JSON.stringify(f.plan),/NEVER_RETURN/);
});

test('unsupported old fan-api schema stays rejected while other producer evidence remains usable and incomplete',async t=>{
 const records=await producerRecords();delete records[0].details.observationSchemaVersion;
 const f=fixture(t,[{name:'fan-api.log',data:jsonl(...nativeFanEnvelope([records[0]]))},{name:'sleep-facts.log',data:jsonl(sleep())}]);
 const p=await buildLogReplayPlan(f.archivePath,{...options,domains:['fan','sleep']});
 assert.equal(p.status,'INCOMPLETE');assert(p.events.some(row=>row.domain==='sleep'));assert(!p.events.some(row=>row.domain==='fan'));
 assert.equal(p.fanApiIngestion.batches[0].normalizedScope.status,'REJECTED');
 assert(hasCode(p,'FAN_API_OBSERVATION_VERSION_MISSING'));
});
