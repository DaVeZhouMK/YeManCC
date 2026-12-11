import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { extract } from './fixtures/legion_motion_consumer/extract_main.mjs';
import { calibrationFixtureChildEnvironment, calibrationToolchainPreamble, makeFreshCalibrationFixtureOutput,
  reclaimCalibrationFixtureScratch } from './fixtures/hc_reviewed_calibration/toolchain.mjs';

const repo = path.resolve(import.meta.dirname, '..');
const workspace = path.resolve(repo, '../../..');
const evidence = path.join(workspace, 'Testing/YMCC/Evidence');
assert.equal(path.parse(workspace).root.toLowerCase(), 'g:\\');
const args = process.argv.slice(2);
const name = args[0]?.startsWith('--') ? undefined : args.shift();
const mode = args[0];
const omitReceipt = mode === '--omit-receipt';
const diskReceipt = mode === '--disk-receipt';
const auditPython = diskReceipt && args[1] === '--audit-python' && args.length === 3 ? path.resolve(args[2]) : null;
assert((args.length === 0 || (args.length === 1 && (omitReceipt || diskReceipt)) || auditPython) &&
  (name === undefined || /^FanAclPrepare-[A-Za-z0-9-]+$/.test(name)),
  'Usage: node tools/fan_session_acl_owner_selftest.mjs [FanAclPrepare-* name] [--omit-receipt | --disk-receipt [--audit-python <workspace Python>]]');
if (auditPython) {
  const rel = path.relative(workspace, auditPython);
  assert(rel && !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..'+path.sep) &&
    fs.statSync(auditPython).isFile() && path.relative(auditPython, fs.realpathSync.native(auditPython)) === '',
    'Audit Python must be a non-redirected workspace file');
}
const out = name ? path.join(evidence, name) : path.join(workspace, 'Temp', 'lc-' + randomBytes(6).toString('hex'));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const inputs = ['native/fan_session_acl.h', 'tools/fan_session_acl_owner_selftest.cpp',
  'tools/fan_session_acl_owner_selftest.mjs', 'tools/fixtures/hc_reviewed_calibration/toolchain.mjs',
  'tools/fixtures/legion_motion_consumer/extract_main.mjs', 'deps/json/json.hpp'];
if (diskReceipt) inputs.push('native/log_jsonl_boundary.h', 'native/log_snapshot_state.h', 'native/log_frequency_policy.h', 'native/sleep_fact_log_record.h');
if (auditPython) inputs.push('tools/log_lane_audit.py', 'tools/ai_log_reader.py', 'tools/verify_log_decision_summary.py');
const bindInputs = () => inputs.map(file => ({ file, sha256: sha(fs.readFileSync(path.join(repo, file))) }));
function sourceBinding() {
  const main = fs.readFileSync(path.join(repo, 'native/main.cpp'), 'utf8');
  const helper = extract(main, 'fanPrepareFormalSessionLogged').code;
  const handler = main.match(/^    ipc_on\("app\.prepareFormalFanSession",[\s\S]*?^    \}\);/m)?.[0];
  assert(handler?.includes('ymcc::fan_session_acl::prepare(application, a.contains("token") ? &token : nullptr, [&] { power.check(); });'),
    'Actual IPC request no longer contains the selected Native prepare');
  assert.match(handler, /return fanPrepareFormalSessionLogged\(\[&\]\(\) -> json \{[\s\S]*?SettingsFileGuard guard;[\s\S]*?return prepare\(\);/,
    'Receipt helper must wrap the guarded operation, not log under its settings guard');
  const diskWriter = diskReceipt ? extract(main, 'appendFanLifecycleLog').code : '';
  return { helper, handlerSha256: sha(handler), diskWriter };
}
const source = sourceBinding();
const receipt = 'appendFanLifecycleLog("fan-session-acl-refused", {{"object", refusal.objectName()}, {"reason", refusal.what()}, {"ownerClass", refusal.ownerClass}});';
assert.equal(source.helper.split(receipt).length, 2);
const selected = omitReceipt ? source.helper.replace(receipt, '(void)refusal;') : source.helper;
const report = { scope: 'Actual Native inspectAcl/prepare and extracted IPC receipt helper; simulated ACL/file operations and logging sink; own process token read only',
  inputs: bindInputs(), binding: { helperSha256: sha(source.helper), handlerSha256: source.handlerSha256, compiledHelperSha256: sha(selected) }, omitReceipt, removed: [] };
if (diskReceipt) {
  report.scope = 'Actual Native ACL decisions, receipt helper, lifecycle writer, JSONL append boundary and failure recorder; ACL, rotation and timestamp are fixture seams; real isolated log I/O and own writer identity';
  report.binding.diskWriterSha256 = sha(source.diskWriter);
}
const vcvars = 'C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';
const script = calibrationToolchainPreamble(vcvars, { boundInheritedPath: true }) +
  `cl /nologo /std:c++20 /utf-8 /EHsc /W4 /WX ${diskReceipt ? '/DYMCC_FAN_DISK_RECEIPT ' : ''}/I"${out}" /I"${path.join(repo, 'deps/json')}" "${path.join(repo, inputs[1])}" /Fo:test.obj /Fe:test.exe /link Advapi32.lib\r\nexit /b %errorlevel%\r\n`;
const env = calibrationFixtureChildEnvironment(out);
for (const key of Object.keys(env)) if (/^(CL|_CL_|LINK|_LINK_)$/i.test(key)) delete env[key];
function run(exe, args, log) {
  const r = spawnSync(exe, args, { cwd: out, env, timeout: 30000, encoding: 'utf8', windowsHide: true });
  const raw = (r.stdout ?? '') + (r.stderr ?? '') + (r.error?.message ?? '');
  fs.writeFileSync(path.join(out, log), raw);
  if (r.error || r.signal) throw r.error ?? new Error(String(r.signal));
  return { exit: r.status, raw };
}
function auditDiskReceipt() {
  // Keep the *actual* bytes, including the malformed seed line and LF receipt
  // boundaries. Never regenerate JSON from stdout or copy the workspace log.
  const source = String.raw`
import collections, hashlib, json, sys, zipfile
from pathlib import Path
repo, out = map(Path, sys.argv[1:])
sys.path.insert(0, str(repo / 'tools'))
from log_lane_audit import audit_zip, source_policy
from verify_log_decision_summary import verify_fan_acl_refusals
log = out / 'fan-lifecycle.log'
raw = log.read_bytes()
first, *lines = raw.splitlines(keepends=True)
assert first == b'{"event":\n' and len(lines) == 8 and all(line.endswith(b'\n') for line in lines)
rows = [json.loads(line) for line in lines]
assert all(row['event'] == 'fan-session-acl-refused' for row in rows)
assert set(row['ownerClass'] for row in rows) == {'current-user','system','administrators','other'}
row_count = len(rows)
pid, birth = rows[0]['pid'], rows[0]['writerProcessCreation100ns']
assert all((row['pid'], row['writerProcessCreation100ns']) == (pid, birth) for row in rows)
expected = dict(collections.Counter(f"{r['object']}/{r['reason']}" for r in rows))
assert set(r['object'] for r in rows) == {'fan-directory','session-sidecar','pending-sidecar'}
policy = source_policy((repo / 'native/main.cpp').read_text(encoding='utf-8-sig'))
archive = out / 'fan-acl-audit-probe.zip'
owned = False
try:
 for reported_birth, relation in ((birth, 'export-writer'), (str(int(birth)-1), 'other-writer')):
  op = dict(schema=1, id=f'{pid}-400-1', writerPid=pid, writerProcessCreation100ns=reported_birth,
            ordinal='1', startedTickMs='400', scope='admitted-ordinary-log-export;diagnostic-correlation-only')
  with zipfile.ZipFile(archive, 'x') as z:
   owned = True
   z.writestr('YeManCC-export-manifest.txt', f'processId={pid}\nexportOperation='+json.dumps(op)+'\n')
   z.writestr('fan-lifecycle.log', raw)
  report = audit_zip(archive, policy)
  assert report['memberReadCoverageComplete'] and report['crcFirstBadEntry'] is None
  result, = [e['fanAclRefusalEvidence'] for e in report['files'] if 'fanAclRefusalEvidence' in e]
  assert result['reportedRows'] == row_count and result['invalidRows'] == 0
  assert result['countsByObjectReason'] == expected and result['writerRelations'] == {relation:row_count}
  assert [e['line'] for e in result['examples']] == list(range(2,row_count+2))
  witness = result['exportWriterWitnessesV1']
  if relation == 'export-writer':
   assert witness['omittedRows'] == row_count-4 and [e['line'] for e in witness['rows']] == list(range(row_count-2,row_count+2))
   for e in witness['rows']:
    loc = e['rawLineLocationV1']
    off, length = loc['byteOffset'], loc['byteLength']
    expected_bytes = lines[e['line']-2]
    assert loc['archiveSha256'] == report['zipSha256'] and loc['archiveEntryOccurrence'] == 0
    assert loc['member'] == 'fan-lifecycle.log' and loc['spanIncludesLf']
    assert off == len(first)+sum(map(len, lines[:e['line']-2]))
    assert raw[off:off+length] == expected_bytes and loc['rawLineSha256'] == hashlib.sha256(expected_bytes).hexdigest()
  else:
   assert witness['rows'] == [] and witness['omittedRows'] == 0
  replay = verify_fan_acl_refusals({'archives':[report]}, [archive])
  assert replay['state'] == 'verified', replay
  verified = replay['byArchiveSha256'][report['zipSha256']]
  assert verified['writerRelations'] == {relation:row_count}
  if relation == 'export-writer':
   assert all('ownerClass' not in e for e in witness['rows'])
   verified_witness = dict(witness, rows=[dict(e, ownerClass=rows[e['line']-2]['ownerClass']) for e in witness['rows']])
   assert verified['members'] == [dict(member='fan-lifecycle.log', archiveEntryOccurrence=0,
                                       exportWriterWitnessesV1=verified_witness)]
  else:
   assert verified['members'] == []
  archive.unlink()
  owned = False
finally:
 if owned: archive.unlink(missing_ok=True)
assert log.read_bytes() == raw
print(json.dumps(dict(sha256=hashlib.sha256(raw).hexdigest(),bytes=len(raw),rows=row_count,
                      writerMatched=row_count,otherBirth=row_count,counts=expected)))
`;
  const actual = path.join(out, 'fan-lifecycle.log');
  const before = sha(fs.readFileSync(actual));
  const result = run(auditPython, ['-B', '-c', source, repo, out], 'archive-audit.log');
  assert.equal(result.exit, 0, result.raw.slice(-3000));
  const receipt = JSON.parse(result.raw);
  assert.equal(receipt.sha256, before);
  assert.equal(sha(fs.readFileSync(actual)), before);
  return receipt;
}
makeFreshCalibrationFixtureOutput(workspace, out);
let resultSha;
try {
  try {
    fs.writeFileSync(path.join(out, 'compile.cmd'), script, { flag: 'wx' });
    fs.writeFileSync(path.join(out, 'fan_prepare_logged.inc'), selected, { flag: 'wx' });
    if (diskReceipt) fs.writeFileSync(path.join(out, 'fan_lifecycle_writer.inc'), source.diskWriter, { flag: 'wx' });
    const compiled = run(process.env.ComSpec ?? 'cmd.exe', ['/d', '/c', 'compile.cmd'], 'compile.log');
    report.compileExit = compiled.exit;
    if (report.compileExit !== 0 && !name) console.error(compiled.raw.slice(-6000));
    if (report.compileExit === 0) {
      report.exeSha256 = sha(fs.readFileSync(path.join(out, 'test.exe')));
      const { exit, raw } = run(path.join(out, 'test.exe'), [], 'run.log');
      report.runExit = exit;
      const summary = raw.match(/^SUMMARY cases=(\d+) passed=(\d+)\r?$/m);
      assert(summary, `Native fixture did not report a summary (exit ${exit}): ${raw.slice(-3000)}`);
      report.cases = Number(summary[1]);
      report.passed = Number(summary[2]);
      report.failed = raw.split(/\r?\n/).filter(line => line.startsWith('FAIL '));
      assert.equal(report.cases - report.passed, report.failed.length);
      if (auditPython && exit === 0) report.archiveAudit = auditDiskReceipt();
    }
    assert.deepEqual(bindInputs(), report.inputs, 'Native fixture inputs changed during execution');
    assert.deepEqual(sourceBinding(), source, 'Selected IPC/helper code changed during execution');
  } finally {
    assert.equal(fs.realpathSync(out).toLowerCase(), out.toLowerCase());
    for (const file of ['test.exe', 'test.obj', 'compile.cmd', 'fan_prepare_logged.inc', 'fan_lifecycle_writer.inc', 'fan-lifecycle.log']) {
      const target = path.join(out, file), entry = fs.lstatSync(target, { throwIfNoEntry: false });
      if (!entry) continue;
      assert(entry.isFile() && entry.nlink === 1 && path.relative(target, fs.realpathSync.native(target)) === '');
      const hash = sha(fs.readFileSync(target));
      fs.unlinkSync(target);
      assert(!fs.lstatSync(target, { throwIfNoEntry: false }));
      report.removed.push({ file, bytes: entry.size, sha256: hash });
    }
    const result = JSON.stringify(report, null, 2) + '\n';
    fs.writeFileSync(path.join(out, 'result.json'), result);
    resultSha = sha(result);
  }
  console.log(JSON.stringify({ compile: report.compileExit, exit: report.runExit, passed: report.passed,
    cases: report.cases, failed: report.failed, resultSha256: resultSha, evidence: name ? out : null,
    archiveAudit: report.archiveAudit,
    individuallyReclaimedBytes: report.removed.reduce((total, row) => total + row.bytes, 0) }));
  process.exitCode = report.compileExit || report.runExit || 0;
} finally {
  if (!name) {
    console.log('FIXTURE_SCRATCH_RECLAIMED ' + JSON.stringify(reclaimCalibrationFixtureScratch(workspace, out)));
  }
}
