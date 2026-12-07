import {selectedNativeTools} from '../release-host-environment.mjs';
/** Read-only parent consumer of completed, independently pinned AsyncRequest runs.
 * verified means evidence integrity, never PASS. No compiler/native process is run.
 * sourceMode=frozen seals historical FAILs; it can never authorize acceptance.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {originalCommittedReadyConsumer} from './owned-run.mjs';
import {extractDeckyReady} from '../decky-update-recovery/native-source-admission.mjs';

export function cancellationDeadline(started, inherited) {
  const parsed = inherited === undefined ? Infinity : Number(inherited);
  assert(inherited === undefined || (/^[0-9]+$/.test(inherited) && Number.isSafeInteger(parsed)), 'INVALID_CANCELLATION_DEADLINE');
  return Math.min(started + 135000, parsed);
}

// Preserve the exact shared prefix in both current and historical fixtures.
// A missing or ambiguous entry is a source-admission error, not a test result.
export function localPeerMainBoundary(source) {
  const entries = [...source.matchAll(/\nint[ \t]+main[ \t]*\([ \t]*(?:int[ \t]+argc[ \t]*,[ \t]*char[ \t]*\*[ \t]*\*[ \t]*argv[ \t]*)?\)[ \t]*(?=\{)/g)];
  assert(entries.length === 1 && entries[0].index > 0, 'LOCAL_PEER_MAIN_BOUNDARY_REQUIRED');
  return entries[0].index;
}

const MODULE = 'tools/ymcc_sim/global/decky-persistent-lifecycle';
const LEGACY = 'tools/decky_binding_cancel_selftest.cpp';
const DRIVER = MODULE + '/typed-legacy-async-request-regression';
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const digest = file => hash(fs.readFileSync(file));
const key = file => path.resolve(file).toLowerCase();
const inside = (root, file) => key(file).startsWith(key(root) + path.sep);
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const integer = (value, label, minimum = 0) => assert(Number.isSafeInteger(value) && value >= minimum, label);
const bool = (value, label) => assert.equal(typeof value, 'boolean', label);
const samePath = (actual, expected, label) => assert.equal(key(actual), key(expected), label);
const fail = label => 'TYPED_ASYNC_PARENT_' + label;

// Exact source-only Ready extraction: main.cpp is never compiled wholesale.
export function verifyTypedAsyncReadyExtraction(row,{repo,workRoot,sourcePins}) {
  const origin='native/main.cpp',sourceFile=path.join(repo,origin),source=fs.readFileSync(sourceFile,'utf8');
  assert.equal(sourcePins.get(origin),digest(sourceFile),fail('READY_SOURCE_PREBINDING'));
  const ready=extractDeckyReady(source);
  assert(row&&row.origin===origin,fail('READY_ORIGIN'));assert.equal(row.originSha256,sourcePins.get(origin));
  assert.deepEqual(row.slice,{begin:ready.index,end:ready.index+ready.code.length,appendNewline:true});assert.equal(row.bytePreserved,true);
  samePath(row.path,path.join(workRoot,'s/native/decky_wake_ready_consumer.inc'),fail('READY_PATH'));
  assert(inside(workRoot,row.path),fail('READY_SCOPE'));samePath(fs.realpathSync(row.path),row.path,fail('READY_REPARSE'));
  assert.equal(row.sha256,hash(Buffer.from(ready.code+'\n')),fail('READY_BYTES'));assert.equal(digest(row.path),row.sha256,fail('READY_CHANGED'));
  return row;
}

// Rebuild the wrapped committed consumer from the pinned frozen main source.
export function verifyTypedAsyncCommittedReadyExtraction(row,{repo,workRoot,sourcePins}) {
  const origin='native/main.cpp',sourceFile=path.join(repo,origin),frozenSource=path.join(workRoot,'s',origin);
  assert.equal(digest(sourceFile),sourcePins.get(origin),fail('COMMITTED_SOURCE_PREBINDING'));
  samePath(fs.realpathSync(frozenSource),frozenSource,fail('COMMITTED_SOURCE_REPARSE'));
  assert.equal(digest(frozenSource),sourcePins.get(origin),fail('COMMITTED_FROZEN_SOURCE'));
  const expected=originalCommittedReadyConsumer(path.join(workRoot,'s'));
  assert.equal(expected.originSha256,sourcePins.get(origin),fail('COMMITTED_ORIGIN'));
  assert.deepEqual(row,expected,fail('COMMITTED_EXTRACTION'));
  assert(inside(workRoot,row.path),fail('COMMITTED_SCOPE'));samePath(fs.realpathSync(row.path),row.path,fail('COMMITTED_REPARSE'));
  return row;
}

export const TYPED_ASYNC_ORDERED_IDS = Object.freeze([
  'inert child did not start', 'owned child handle unavailable', 'child identity mismatch',
  'production request did not reach silent fixture', 'elapsed < 1500', 'returned',
  'failure == mirror-bootstrap-canceled', 'childExited', 'closed()',
  '!runtime.snapshot().enabled', 'runtime.snapshot().pid == 0', 'stayedOff',
]);
const KINDS = ['http-silent', 'ws-silent'];
const STOPS = ['shutdown', 'fatal', 'client-harvest'];
const ROWS = STOPS.flatMap(stop => KINDS.map(kind => stop + '.' + kind));
const BUDGETS = Object.freeze({compileMs:60000, nativeBindingCancelMs:20000,
  outerTypedGateMs:135000, shutdownMs:1500, callbackOwnerReleaseMs:1500});

/** Reconstruct the legacy contract from the bound source, not child constants. */
export function reconstructTypedAsyncOriginalContract(source) {
  const ordered = [
    'if(output.parent_path()!=std::filesystem::path(image).parent_path())return 2;',
    'if(WSAStartup(MAKEWORD(2,2),&sockets))return 3;',
    'GetTickCount64()+4000', '"inert child did not start"',
    '"owned child handle unavailable"', '"child identity mismatch"',
    'WaitForSingleObject(server.accepted,3000)',
    'Sleep(40);const auto stopAt=GetTickCount64();runtime.shutdown();',
    'WaitForSingleObject(child,1000)', 'GetTickCount64()+1500',
    'const bool ok=elapsed<1500&&returned&&failure=="mirror-bootstrap-canceled"&&childExited&&closed()&&!runtime.snapshot().enabled&&runtime.snapshot().pid==0;',
    'runtime.requestBindingRefresh(3);runtime.requestTransportRecovery();runtime.requestLaunchAdmissionRefresh();runtime.shutdown();',
    'const bool stayedOff=!runtime.snapshot().enabled&&runtime.snapshot().pid==0;',
  ];
  let last = -1;
  for (const token of ordered) {
    const at = source.indexOf(token, last + 1);
    assert(at > last, fail('LEGACY_CONDITION_OR_ORDER_CHANGED:') + token); last = at;
  }
  assert(source.includes('const auto deadline=GetTickCount64()+7000;'), fail('REQUEST_DEADLINE'));
  return {legacySource:LEGACY, kinds:KINDS, globalPreconditions:['output parent is executable parent','WSAStartup succeeds'],
    orderedPerKind:TYPED_ASYNC_ORDERED_IDS.map((id, i) => ({ordinal:i+1,id})),
    requestDeadlineMs:7000, loaderStartMs:4000, acceptedMs:3000, beforeStopSleepMs:40,
    shutdownMs:1500, childExitMs:1000, callbackOwnerReleaseMs:1500, legacyRunNativeMs:20000};
}

/** Structural checks grant no source-current or behavioral acceptance. */
export function validateTypedAsyncParentEnvelope(value) {
  assert.equal(value.schemaVersion, 1); assert.equal(value.id, 'sidecar.decky-typed-legacy-async-request');
  bool(value.passed, fail('VERDICT_BOOLEAN')); assert.equal(value.status, value.passed ? 'PASS' : 'FAIL');
  assert.equal(value.fullPersistentAcceptance, false);
  assert.deepEqual(value.sourceChanged, []); assert.deepEqual(value.toolsChanged, []);
  assert.equal(value.maxArtifactInputs, 3072);
  assert.deepEqual(Object.keys(value.budgets).sort(), [...Object.keys(BUDGETS), 'reference'].sort());
  for (const [name, ms] of Object.entries(BUDGETS)) assert.equal(value.budgets[name], ms, fail('BUDGET:') + name);
  integer(value.elapsedMs, fail('OUTER_ELAPSED')); assert(value.elapsedMs <= 135000, fail('OUTER_DEADLINE'));
  assert.deepEqual(value.executions.map(row => row.id), ['legacy-compile','legacy-native','typed-compile','typed-native']);
  let total = 0;
  value.executions.forEach((row, i) => {
    const cap = i % 2 === 0 ? 60000 : 20000;
    assert.equal(row.originalBudgetMs, cap, fail('PROCESS_BUDGET'));
    assert(row.timeoutMs > 0 && row.timeoutMs <= cap, fail('PROCESS_TIMEOUT'));
    integer(row.elapsedMs, fail('PROCESS_ELAPSED')); assert(row.elapsedMs <= row.timeoutMs, fail('PROCESS_DEADLINE'));
    assert.equal(row.signal, null); assert.equal(row.error, null);
    assert.equal(row.exitCode, i === 3 ? (value.passed ? 0 : 1) : (i === 1 ? value.legacyRegression.naturalExit : 0));
    total += row.elapsedMs;
  });
  assert(total <= value.elapsedMs, fail('SHARED_OUTER_BUDGET'));
  assert.equal(value.legacyRegression.source, LEGACY);
  assert.equal(value.legacyRegression.historicalResultsReclassified, false);
  assert(['PASS','FAIL'].includes(value.legacyRegression.status), fail('LEGACY_NOT_EXECUTED'));
  assert.equal(value.nodeToolProof.sourceApprovalGranted, false);
  assert(/^[a-f0-9]{64}$/.test(value.nodeToolProof.graphSha256), fail('NODE_GRAPH_PIN'));
  return value;
}

const destroyed = s => s?.fullyDestroyed === true && s.childExited === true &&
  ['handles','pendingIo','activeCalls','jobActiveProcesses','ownerHandles','ownerPendingIo',
    'readerHandles','readerPendingIo','clientHandles','processId'].every(name => s[name] === 0);

function direct(row, kind, mode) {
  assert.equal(row.kind, kind); assert.equal(row.retentionNegative, mode === 'retain');
  assert.equal(row.deadlineMs, mode === 'renew' ? 700 : 1500); assert.equal(row.callbackCloseDeadlineMs, 1500);
  integer(row.elapsedMs, fail('DIRECT_ELAPSED')); bool(row.passed, fail('DIRECT_VERDICT'));
  const okay = row.accepted === true && row.reason === 'mirror-bootstrap-canceled' &&
    row.elapsedMs < row.deadlineMs && row.callbackOwnersReleased === true &&
    row.freshUncanceledToken === true && row.lateOldCallbacksDidNotAffectActualNewRequest === true &&
    row.atExit.registrations > 0 && row.atExit.handleClosingCallbacks === row.atExit.registrations &&
    row.atExit.callbacksAfterOffStarted > 0 && (mode !== 'retain' || row.originalClosedPredicateWhileRetained === false);
  assert.equal(row.passed, okay, fail('DIRECT_REPORTED_VERDICT:') + row.id);
  // These are required controls, never substitutes for the six lifecycle rows.
  assert(okay, fail('DIRECT_OR_NEGATIVE_FAILED:') + row.id);
}

/** Independently derive all 12 ordered booleans from native observations.
 * Runtime.enabled/pid and initial admission are only present as assertion.actual;
 * callback completion is cross-checked against telemetry, never process death.
 * This in-memory check alone grants no disk/source acceptance.
 */
export function reconstructTypedAsyncNative(raw, {executablePath}) {
  assert.equal(raw.schema, 'ymcc.typed-legacy-async-request.v1');
  assert.equal(raw.productCallbackMode, 'typed-only; legacy macro absent');
  for (const name of ['fullPersistentAcceptance','officialLoaderExecuted','physicalSleepPerformed','externalNetwork']) assert.equal(raw[name], false);
  assert.equal(raw.realSteamActions, 0); assert.equal(raw.noStopPolicyInterposition, true);
  assert.equal(raw.originalNativeBudgetMs, 20000); integer(raw.elapsedMs, fail('NATIVE_ELAPSED'));
  assert(raw.elapsedMs < 20000, fail('NATIVE20S')); assert(!raw.error, fail('UNEXPECTED_NATIVE_ERROR'));
  assert.deepEqual(raw.originalTypedRows.map(row => row.id), ROWS, fail('ROW_MEMBERSHIP'));
  const failures = [], ordered = [];
  for (const [index, row] of raw.originalTypedRows.entries()) {
    assert(!row.error, fail('ROW_ERROR')); assert.equal(row.kind, KINDS[index % 2]); assert.equal(row.stop, STOPS[Math.floor(index / 2)]);
    assert.equal(row.deadlineMs, 1500); assert.equal(row.callbackCloseDeadlineMs, 1500); assert.equal(row.nativeBudgetMs, 20000);
    assert.deepEqual(row.originalAssertions.map(a => a.id), TYPED_ASYNC_ORDERED_IDS, fail('ORDERED_12:') + row.id);
    const a = row.originalAssertions, t = row.afterStopAsync, actual = a.map(x => x.actual);
    integer(actual[0], fail('LOADER_PID'), 1); bool(actual[1], fail('LOADER_HANDLE'));
    assert.equal(typeof actual[2], 'string'); samePath(actual[2], executablePath, fail('LOADER_IDENTITY'));
    for (const i of [3,5,7,8,9,11]) bool(actual[i], fail('ACTUAL_BOOLEAN'));
    integer(actual[4], fail('SHUTDOWN_MS')); integer(actual[10], fail('RUNTIME_PID'));
    assert.equal(actual[4], row.shutdownMs); assert.equal(actual[5], t.bindingReturned);
    assert.equal(actual[6], t.reason); assert.equal(actual[7], row.ownedLoaderExitObserved);
    assert.equal(actual[8], t.callbackOwnersReleasedObserved);
    const checks = [actual[0] > 0, actual[1], key(actual[2]) === key(executablePath), actual[3],
      row.shutdownMs < 1500, t.bindingReturned === true, t.reason === 'mirror-bootstrap-canceled',
      row.ownedLoaderExitObserved === true, t.callbackOwnersReleasedObserved === true,
      actual[9] === false, actual[10] === 0, actual[11] === true];
    a.forEach((condition, i) => {
      assert.equal(condition.passed, checks[i], fail('RECONSTRUCTED_CONDITION:') + row.id + '/' + condition.id);
      assert.equal(condition.status, checks[i] ? 'PASS' : 'FAIL', fail('CONDITION_STATUS'));
    });
    const originalPredicate = checks.every(Boolean);
    const independent = row.committedRefresh === true && row.beforeOff.pendingIo > 0 && row.beforeOff.processId > 0 &&
      row.beforeOff.jobActiveProcesses > 0 && row.activeAsync.weakCount === (row.kind === 'ws-silent' ? 2 : 1) &&
      row.activeAsync.registrations > 0 && destroyed(row.atExit) && checks[11] &&
      row.latePlansBefore === row.latePlansAfter && row.lateCreatesBefore === row.lateCreatesAfter &&
      row.cefUnaffected === true && row.workerExitObserved === true && t.unexpectedError === 0 &&
      (row.stop !== 'fatal' || row.faultBeforeLate === 'decky-render-failed');
    assert.equal(row.currentResourceAndIdentityChecks, independent, fail('RESOURCE_REPORT'));
    assert(independent, fail('RESOURCE_OR_IDENTITY_FAILED'));
    assert.equal(row.originalPredicate, originalPredicate, fail('ORIGINAL_PREDICATE'));
    assert.equal(row.passed, originalPredicate && independent, fail('TYPED_ROW_VERDICT'));
    integer(row.workerJobForceCalls, fail('JOB_FORCE_COUNT'));
    if (row.passed) {
      assert.equal(t.weakLive, 0); assert.equal(t.handleClosingCallbacks, t.registrations);
      assert(t.callbacksAfterOffStarted > 0, fail('REAL_CALLBACK_OBSERVATION_REQUIRED'));
    }
    const failedOriginalAssertions = checks.flatMap((okay, i) => okay ? [] : [TYPED_ASYNC_ORDERED_IDS[i]]);
    if (!row.passed) failures.push({id:row.id, failedOriginalAssertions,
      workerJobForceCalls:row.workerJobForceCalls, afterStopAsync:t});
    ordered.push({id:row.id, conditions:a.map((condition, i) => ({ordinal:i+1, id:condition.id, passed:checks[i], actual:condition.actual}))});
  }
  assert.deepEqual(raw.directAsyncRequestConsumers.map(r => r.id), KINDS.map(k => 'current.direct-real-async-cancel.' + k));
  assert.deepEqual(raw.negativeControls.map(r => r.id), KINDS.flatMap(k => [
    'negative.old-cancel-and-late-callback-isolation.' + k, 'negative.retained-callback-owner.' + k]));
  raw.directAsyncRequestConsumers.forEach((row, i) => direct(row, KINDS[i], 'normal'));
  raw.negativeControls.forEach((row, i) => direct(row, KINDS[Math.floor(i / 2)], i % 2 ? 'retain' : 'renew'));
  assert.deepEqual(raw.coldAsyncCalibration.map(r => r.index), [0,1]);
  let calibrationPassed = true;
  for (const [i, row] of raw.coldAsyncCalibration.entries()) {
    for (const name of ['beforeHandles','afterHandles','stableSamples']) integer(row[name], fail('CALIBRATION_COUNTER'));
    assert(Array.isArray(row.samples) && row.samples.length > 0, fail('CALIBRATION_SAMPLES'));
    row.samples.forEach(n => integer(n, fail('CALIBRATION_SAMPLE')));
    assert.equal(row.samples.at(-1), row.afterHandles, fail('CALIBRATION_LAST_SAMPLE'));
    integer(row.stableSamples, fail('CALIBRATION_STABILITY')); // Stability may exceed ten while the unchanged second count-return condition remains false.
    let tail = 1; for (let j = row.samples.length - 2; j >= 0 && row.samples[j] === row.samples.at(-1); --j) ++tail;
    assert(row.stableSamples <= tail, fail('CALIBRATION_STABILITY_REPORT'));
    if (tail < row.samples.length) assert.equal(row.stableSamples, tail - 1, fail('CALIBRATION_STABILITY_SEQUENCE'));
    else assert(row.stableSamples === tail || row.stableSamples === tail - 1, fail('CALIBRATION_STABILITY_SEQUENCE'));
    assert.deepEqual(row.probes.map(r => r.id), KINDS.map(k => 'current.direct-real-async-cancel.' + k));
    row.probes.forEach((probe, j) => direct(probe, KINDS[j], 'normal'));
    if (row.stableSamples < 10 || (i === 1 && row.beforeHandles !== row.afterHandles)) calibrationPassed = false;
  }
  assert.deepEqual(raw.coldContextCalibration.map(r => r.index), [0,1]);
  assert.equal(raw.coldContextCalibration[1].beforeHandles, raw.coldContextCalibration[1].afterHandles, fail('CONTEXT_CALIBRATION'));
  for (const name of ['parentHandlesBefore','parentHandlesAfter','parentThreadsBefore','parentThreadsAfter']) integer(raw[name], fail('PARENT_COUNTER'));
  const strictParentHandlesEqual = raw.parentHandlesBefore === raw.parentHandlesAfter;
  const strictParentThreadsEqual = raw.parentThreadsBefore === raw.parentThreadsAfter;
  assert.equal(raw.strictParentHandlesEqual, strictParentHandlesEqual, fail('HANDLE_EQUALITY_REPORT'));
  assert.equal(raw.strictParentThreadsEqual, strictParentThreadsEqual, fail('THREAD_EQUALITY_REPORT'));
  assert.equal(raw.calibrationPassed, calibrationPassed, fail('CALIBRATION_REPORT'));
  const passed = failures.length === 0 && strictParentHandlesEqual && strictParentThreadsEqual && calibrationPassed;
  assert.equal(raw.passed, passed, fail('NATIVE_VERDICT'));
  return {passed, ordered, summary:{typedRows:6, typedPassed:6-failures.length, typedFailed:failures.length,
    originalPredicatesPerRow:12, directActualAsyncConsumers:2, negativeControls:4, failures,
    strictParentHandlesEqual, strictParentThreadsEqual, calibrationPassed, fullPersistentAcceptance:false},
    missingPredicates:[...failures.flatMap(row => row.failedOriginalAssertions.map(predicate => ({rowId:row.id,predicate}))),
      ...(!calibrationPassed ? [{rowId:'parent',predicate:'WinHTTP calibrationPassed'}] : []),
      ...(!strictParentHandlesEqual ? [{rowId:'parent',predicate:'strictParentHandlesEqual',before:raw.parentHandlesBefore,after:raw.parentHandlesAfter}] : []),
      ...(!strictParentThreadsEqual ? [{rowId:'parent',predicate:'strictParentThreadsEqual',before:raw.parentThreadsBefore,after:raw.parentThreadsAfter}] : [])]};
}
/** Caller supplies sourcePins/toolPins captured before child execution and a
 * trusted result pin. Never derive new approval hashes from the child receipt.
 * sourcePins: Map<repo-relative path, sha256>; toolPins: Map<canonical path, pin>.
 * workRoot/evidenceRoot are the exact original child's roots, not umbrella roots.
 * Frozen mode additionally requires currentRepo and a separate frozen repo view;
 * its envelope always has allowAcceptance=false, including for a historical PASS.
 */
export function validateTypedAsyncRequestParentReceipt(value, {
  repo, evidenceRoot, workRoot, sourcePins, toolPins, receiptPin,
  sourceMode = 'current', currentRepo = repo,
}) {
  validateTypedAsyncParentEnvelope(value);
  assert(sourcePins instanceof Map && sourcePins.size > 0, fail('SOURCE_PREBINDING_REQUIRED'));
  assert(toolPins instanceof Map && toolPins.size > 0, fail('TOOL_PREBINDING_REQUIRED'));
  assert(['current','frozen'].includes(sourceMode), fail('SOURCE_MODE'));
  if (sourceMode === 'frozen') assert(key(currentRepo) !== key(repo), fail('SEPARATE_FROZEN_VIEW_REQUIRED'));
  else samePath(currentRepo, repo, fail('CURRENT_REPO_FORWARDING'));
  const verify = (row, root) => {
    assert(row && typeof row.path === 'string' && path.isAbsolute(row.path) && /^[a-f0-9]{64}$/.test(row.sha256), fail('FILE_PIN'));
    if (root) assert(inside(root, row.path), fail('OWNED_FILE_ESCAPE:') + row.path);
    samePath(fs.realpathSync(row.path), row.path, fail('REPARSE_FILE'));
    assert.equal(digest(row.path), row.sha256, fail('FILE_CHANGED:') + row.path);
    if (row.bytes !== undefined) assert.equal(fs.statSync(row.path).size, row.bytes, fail('FILE_SIZE'));
    return row;
  };
  const originalResult = verify(receiptPin, evidenceRoot);
  samePath(originalResult.path, path.join(evidenceRoot, 'result.json'), fail('RESULT_LOCATION'));
  assert.deepEqual(read(originalResult.path), value, fail('ORIGINAL_RESULT_MISMATCH'));
  for (const root of [repo,evidenceRoot,workRoot]) samePath(fs.realpathSync(root), root, fail('ROOT_REPARSE'));
  const sourceSeen = new Set(), compilePins = new Map(), staleSources = [];
  assert(Array.isArray(value.sourceInputs) && value.sourceInputs.length > 0 && value.sourceInputs.length <= 256);
  for (const row of value.sourceInputs) {
    assert(typeof row.path === 'string' && !path.isAbsolute(row.path) && !row.path.includes('\\') &&
      row.path.split('/').every(p => p && p !== '.' && p !== '..'), fail('SOURCE_PATH'));
    assert(!sourceSeen.has(row.path), fail('DUPLICATE_SOURCE')); sourceSeen.add(row.path);
    assert.equal(sourcePins.get(row.path), row.sha256, fail('SOURCE_NOT_PREBOUND:') + row.path);
    verify({...row,path:path.join(repo,row.path)}, repo);
    const live = path.join(currentRepo, row.path);
    if (!fs.existsSync(live) || digest(live) !== row.sha256) staleSources.push(row.path);
    const frozen = path.join(workRoot, 's', row.path);
    if (fs.existsSync(frozen)) { verify({...row,path:frozen}, workRoot); compilePins.set(key(frozen), row); }
  }
  if (sourceMode === 'current') assert.deepEqual(staleSources, [], fail('CURRENT_SOURCE_STALE'));
  for (const name of [DRIVER+'.mjs',DRIVER+'.cpp',DRIVER+'.test.mjs',LEGACY,
    'tools/decky_binding_runtime_selftest.cpp','tools/decky_sidebar_bootstrap_selftest.cpp',
    'native/decky_sidebar_runtime.h','native/decky_binding_client.h','native/decky_binding_process_owner.h',
    'native/decky_sidebar_async_http.h',MODULE+'/owned-tools.json',
    'tools/ymcc_sim/global/decky-update-recovery/native-launch-noio/native-tools.json']) {
    assert(sourceSeen.has(name), fail('REQUIRED_SOURCE:') + name);
  }
  assert.deepEqual(read(path.join(evidenceRoot,'SOURCE-PINS.json')), value.sourceInputs, fail('SOURCE_PRECOMPILE_RECEIPT'));
  assert.deepEqual(read(path.join(evidenceRoot,'TOOL-PINS.json')), value.toolArtifacts, fail('TOOL_PRECOMPILE_RECEIPT'));
  const toolSeen = new Set();
  assert(value.toolArtifacts.length > 0 && value.toolArtifacts.length <= 3072);
  for (const row of value.toolArtifacts) {
    const id = key(row.path); assert(!toolSeen.has(id), fail('DUPLICATE_TOOL')); toolSeen.add(id);
    const bound = toolPins.get(id); assert(bound, fail('TOOL_NOT_PREBOUND:') + row.path);
    assert.equal(bound.sha256, row.sha256, fail('TOOL_PREBINDING_CHANGED')); verify(row); compilePins.set(id, row);
  }
  const declarationPath = path.join(repo,MODULE,'typed-async-source-inputs.json');
  // Declaration is optional for older sidecar runs; every frozen source still
  // needs an external pin, and both compiler graphs require complete membership.
  if (sourcePins.has(MODULE+'/typed-async-source-inputs.json')) {
    assert.equal(digest(declarationPath), sourcePins.get(MODULE+'/typed-async-source-inputs.json'));
    assert.deepEqual([...sourceSeen].sort(), [...read(declarationPath).files].sort(), fail('SOURCE_DECLARATION_MEMBERSHIP'));
  }
  const originalContract = reconstructTypedAsyncOriginalContract(fs.readFileSync(path.join(repo,LEGACY),'utf8'));
  assert.deepEqual(value.originalContract, originalContract, fail('ORIGINAL_CONTRACT'));
  assert.deepEqual(read(path.join(evidenceRoot,'ORIGINAL-CONTRACT.json')), originalContract, fail('ORIGINAL_CONTRACT_FILE'));
  const runtime = fs.readFileSync(path.join(repo,'tools/decky_binding_runtime_selftest.cpp'),'utf8');
  // Current producers declare the closed shared prefix explicitly. Historical
  // frozen views may predate that marker; their original main boundary remains
  // valid provenance only and still cannot authorize current acceptance.
  const markedHelpersEnd=runtime.indexOf('\n// YMCC_DECKY_RUNTIME_SHARED_PREAMBLE_END');
  const sharedHelpersEnd=markedHelpersEnd>=0?markedHelpersEnd:sourceMode==='frozen'?runtime.indexOf('\nint main(int argc,char** argv){'):-1;
  assert(sharedHelpersEnd>0,fail('SHARED_HELPER_BOUNDARY_REQUIRED'));

  const peer = fs.readFileSync(path.join(repo,'tools/decky_sidebar_bootstrap_selftest.cpp'),'utf8');
  const legacy = fs.readFileSync(path.join(repo,LEGACY),'utf8');
  const ioBegin = legacy.indexOf('                AsyncRequest request(');
  const extractions = [
    {name:'helpers',origin:'tools/decky_binding_runtime_selftest.cpp',source:runtime,begin:0,end:sharedHelpersEnd},
    {name:'local-peer',origin:'tools/decky_sidebar_bootstrap_selftest.cpp',source:peer,begin:0,end:localPeerMainBoundary(peer)},
    {name:'original-io',origin:LEGACY,source:legacy,begin:ioBegin,end:legacy.indexOf('\n            }catch',ioBegin)},
  ];
  const readyDeclared=fs.readFileSync(path.join(repo,DRIVER+'.mjs'),'utf8').includes("originalReadyConsumer(path.join(work,'s'),{write:true})");
  if(sourceMode==='current')assert(readyDeclared,fail('CURRENT_READY_EXTRACTION_REQUIRED'));
  const committedDeclared=fs.readFileSync(path.join(repo,DRIVER+'.mjs'),'utf8').includes("originalCommittedReadyConsumer(path.join(work,'s'),{write:true})");
  if(sourceMode==='current')assert(committedDeclared,fail('CURRENT_COMMITTED_EXTRACTION_REQUIRED'));
  assert.equal(value.generated.length, 3+(readyDeclared?1:0)+(committedDeclared?1:0), fail('EXTRACTION_MEMBERSHIP'));
  extractions.forEach((expected, i) => {
    const row = value.generated[i]; assert(expected.begin >= 0 && expected.end > expected.begin, fail('EXTRACTION_BOUNDARY'));
    assert.equal(row.origin, expected.origin); assert.equal(row.originSha256, sourcePins.get(expected.origin));
    assert.equal(row.begin, expected.begin); assert.equal(row.end, expected.end);
    assert.equal(row.appendNewline, true); assert.equal(row.bytePreserved, true);
    samePath(row.path, path.join(workRoot,'s/tools/typed-legacy-async-request-'+expected.name+'.inc'), fail('EXTRACTION_PATH'));
    assert.equal(hash(Buffer.from(expected.source.slice(expected.begin, expected.end)+'\n')), row.sha256, fail('EXTRACTED_BYTES'));
    verify(row, workRoot); compilePins.set(key(row.path), row);
  });
  if(readyDeclared){const ready=verifyTypedAsyncReadyExtraction(value.generated[3],{repo,workRoot,sourcePins});compilePins.set(key(ready.path),ready);}
  if(committedDeclared){const committed=verifyTypedAsyncCommittedReadyExtraction(value.generated[3+(readyDeclared?1:0)],{repo,workRoot,sourcePins});compilePins.set(key(committed.path),committed);}
  assert.deepEqual(read(path.join(evidenceRoot,'GENERATED.json')), value.generated, fail('EXTRACTION_FILE'));
  const native = selectedNativeTools().native;
  const driverSource=fs.readFileSync(path.join(repo,DRIVER+'.mjs'),'utf8');
  const guiFlagsDeclared=driverSource.includes("'/SUBSYSTEM:WINDOWS','/ENTRY:mainCRTStartup'");
  const guiGuardDeclared=driverSource.includes('TYPED_NATIVE_GUI_REQUIRED');
  assert.equal(guiFlagsDeclared,guiGuardDeclared,fail('GUI_CONTRACT_PARTIAL'));
  // Historical frozen console receipts remain integrity-only. Current production
  // same-image evidence must reproduce the actual Windows GUI subsystem.
  if(sourceMode==='current')assert.equal(guiFlagsDeclared,true,fail('CURRENT_GUI_CONTRACT_REQUIRED'));
  const typedLinkFlags=guiFlagsDeclared?['/SUBSYSTEM:WINDOWS','/ENTRY:mainCRTStartup']:[];
  const libraries = ['advapi32.lib','user32.lib','userenv.lib','winhttp.lib','ws2_32.lib','bcrypt.lib','shell32.lib'];
  const flags = ['/nologo','/std:c++20','/utf-8','/EHsc','/MT','/O2','/DNOMINMAX','/DUNICODE','/D_UNICODE',
    '/I'+path.join(workRoot,'s/native'),'/I'+path.join(workRoot,'s/deps/json'),'/I'+path.join(workRoot,'s/tools')];
  const old = path.join(workRoot,'l'), exe = path.join(workRoot,'steam.exe');
  const expectedArgs = [
    [...flags,path.join(workRoot,'s',LEGACY),'/sourceDependencies',path.join(old,'d.json'),'/Fo'+path.join(old,'p.obj'),'/Fe'+path.join(old,'legacy.exe'),'/link',...libraries],
    [path.join(old,'binding-fixtures')],
    [...flags,'/Bv','/W4','/WX','/UYMCC_DECKY_RUNTIME_LEGACY_FIXTURE',path.join(workRoot,'s',DRIVER+'.cpp'),'/sourceDependencies',path.join(workRoot,'d.json'),'/Fo'+path.join(workRoot,'p.obj'),'/Fe'+exe,'/link',...typedLinkFlags,...libraries],
    [path.join(workRoot,'binding-fixtures')],
  ];
  value.executions.forEach((row, i) => {
    assert.deepEqual(row.args, expectedArgs[i], fail('COMMAND_CHANGED:')+row.id);
    samePath(row.cwd, i < 2 ? old : workRoot, fail('PROCESS_CWD'));
    samePath(row.program.path, i % 2 === 0 ? native.compiler : i === 1 ? path.join(old,'legacy.exe') : exe, fail('PROCESS_PROGRAM'));
    verify(row.program, i % 2 === 0 ? undefined : workRoot);
    if (i % 2 === 0) assert.equal(toolPins.get(key(row.program.path))?.sha256, row.program.sha256, fail('COMPILER_NOT_PREBOUND'));
    for (const channel of ['stdout','stderr']) {
      samePath(row[channel].path,path.join(evidenceRoot,row.id+'.'+channel+'.log'),fail('PROCESS_LOG_PATH'));
      verify(row[channel], evidenceRoot);
    }
    assert.deepEqual(read(path.join(evidenceRoot,row.id+'.process.json')),row,fail('PROCESS_ORIGINAL'));
  });
  const graphCounts = [];
  for (const [i, graphPin] of [value.legacyRegression.compilerGraph, value.compilerGraph].entries()) {
    samePath(graphPin.path,path.join(i === 0 ? old : workRoot,'d.json'),fail('GRAPH_PATH')); verify(graphPin,workRoot);
    const graph = read(graphPin.path); assert.equal(graph.Version,'1.2');
    const files = [graph.Data.Source,...graph.Data.Includes];
    samePath(graph.Data.Source,path.join(workRoot,'s',i === 0 ? LEGACY : DRIVER+'.cpp'),fail('GRAPH_SOURCE'));
    assert.equal(files.length,graphPin.inputs); assert.equal(graphPin.allDeclared,true); assert.equal(graphPin.osLoadedModuleGraph,false);
    const seen = new Set();
    for (const file of files) {
      // MSVC records repeatable SDK headers once per include occurrence.
      // Preserve the raw graph count and check every occurrence against its pin.
      seen.add(key(file));
      const pin = compilePins.get(key(file)); assert(pin,fail('UNDECLARED_COMPILER_INPUT:')+file);
      verify({...pin,path:file});
    }
    for (const file of i === 0 ? [path.join(workRoot,'s',LEGACY)] : value.generated.map(r=>r.path))
      assert(seen.has(key(file)),fail('MISSING_GRAPH_INPUT'));
    graphCounts.push(files.length);
  }
  assert.equal(value.nativeArtifacts.length,3); assert(value.toolArtifacts.length+value.nativeArtifacts.length+value.generated.length <= 3072);
  const artifactPaths = [exe,path.join(workRoot,'bin/cef/fixture/steamwebhelper.exe'),path.join(workRoot,'p.obj')];
  value.nativeArtifacts.forEach((row,i)=>{samePath(row.path,artifactPaths[i],fail('NATIVE_ARTIFACT_MEMBERSHIP'));verify(row,workRoot);});
  assert.equal(value.nativeArtifacts[0].sha256,value.nativeArtifacts[1].sha256,fail('CEF_SELF_IMAGE'));
  assert.deepEqual(value.nativeArtifacts[0],value.executions[3].program,fail('EXECUTED_NATIVE_IDENTITY'));
  const nativeImage=fs.readFileSync(exe),nativePe=nativeImage.readUInt32LE(0x3c);
  assert(nativePe>=0x40&&nativePe+94<=nativeImage.length&&nativeImage.readUInt32LE(nativePe)===0x4550,fail('NATIVE_PE_HEADER'));
  assert.equal(nativeImage.readUInt16LE(nativePe+4),0x8664,fail('NATIVE_X64'));
  assert.equal(nativeImage.readUInt16LE(nativePe+24),0x20b,fail('NATIVE_PE32PLUS'));
  assert.equal(nativeImage.readUInt16LE(nativePe+24+68),guiFlagsDeclared?2:3,fail('NATIVE_GUI_SUBSYSTEM'));
  if(guiFlagsDeclared){samePath(value.nativeImage.path,exe,fail('NATIVE_IMAGE_PATH'));verify(value.nativeImage,workRoot);assert.equal(value.nativeImage.subsystem,2);assert.equal(value.nativeImage.sourceBuilt,true);}

  samePath(value.raw.path,path.join(evidenceRoot,'native-result.json'),fail('RAW_PATH')); verify(value.raw,evidenceRoot);
  const raw = read(value.raw.path);
  const workRaw = path.join(workRoot,'native-result.json'); assert.equal(digest(workRaw),value.raw.sha256,fail('NATIVE_RAW_COPY'));
  const stdoutValue = row => JSON.parse(fs.readFileSync(row.stdout.path,'utf8').trim().split(/\r?\n/).at(-1));
  assert.deepEqual(stdoutValue(value.executions[3]),raw,fail('NATIVE_STDOUT'));
  const reconstructed = reconstructTypedAsyncNative(raw,{executablePath:exe});
  assert.deepEqual(value.summary,reconstructed.summary,fail('CHILD_SUMMARY'));
  samePath(value.mapping.path,path.join(evidenceRoot,'ORDERED-MAPPING.json'),fail('MAPPING_PATH')); verify(value.mapping,evidenceRoot);
  const mapping = read(value.mapping.path);
  assert.deepEqual(mapping,raw.originalTypedRows.map(row=>({id:row.id,kind:row.kind,stop:row.stop,status:row.passed?'PASS':'FAIL',
    legacyEquivalentCallOrder:row.stop==='shutdown',
    difference:row.stop==='client-harvest'?'Current Client.cancel is followed by a measured callback harvest before Runtime.shutdown. This is additional evidence and cannot replace the original immediate Runtime.shutdown order.':row.stop==='fatal'?'Same immediate owned stop, with explicit fatal reason added.':'Exact original immediate shutdown ordering and original deadlines retained.',
    originalAssertions:row.originalAssertions,raw:value.raw,actualAsync:row.afterStopAsync,currentResources:row.atExit})),fail('ORDERED_MAPPING'));
  const originalLegacy = read(path.join(evidenceRoot,'LEGACY-RESULT.json'));
  assert.deepEqual(value.legacyRegression,originalLegacy,fail('INDEPENDENT_LEGACY_RESULT'));
  const oldRun = originalLegacy;
  assert.deepEqual(oldRun.compile,value.executions[0],fail('LEGACY_COMPILE_RECEIPT'));
  samePath(oldRun.raw.path,path.join(old,'binding-cancel-results.json'),fail('LEGACY_RAW_PATH')); verify(oldRun.raw,workRoot);
  const legacyRaw = read(oldRun.raw.path); assert.deepEqual(oldRun.rawValue,legacyRaw,fail('LEGACY_RAW'));
  assert.deepEqual(stdoutValue(value.executions[1]),legacyRaw,fail('LEGACY_STDOUT'));
  assert.deepEqual(legacyRaw.cases.map(r=>r.kind),KINDS,fail('LEGACY_CASES'));
  const legacyOkay = legacyRaw.cases.map(row => {
    assert.equal(row.deadlineMs,1500); integer(row.shutdownMs,fail('LEGACY_SHUTDOWN_MS'));
    const okay = row.shutdownMs < 1500 && row.bindingReturned === true && row.bindingReason === 'mirror-bootstrap-canceled' &&
      row.ownedChildExitObserved === true && row.requestCallbackOwnersReleased === true && row.offSurvivedLateRequests === true;
    assert.equal(row.ok,okay,fail('LEGACY_CONDITIONS')); return okay;
  }).every(Boolean);
  assert.equal(legacyRaw.ok,legacyOkay); assert.equal(oldRun.status,legacyOkay?'PASS':'FAIL');
  assert.equal(oldRun.naturalExit,legacyOkay?0:1);
  assert.equal(legacyRaw.realSteamActions,0); assert.equal(legacyRaw.officialLoaderExecuted,false);
  assert.equal(value.passed,reconstructed.passed && legacyOkay,fail('RESULT_VERDICT'));
  const firstFailure = reconstructed.summary.typedFailed ? 'UNMET_ORIGINAL_TYPED_CALLBACK_INVARIANTS' :
    !raw.calibrationPassed ? 'CALIBRATION_FAILED' : !raw.strictParentHandlesEqual ? 'HANDLE_EQUALITY' :
      !raw.strictParentThreadsEqual ? 'THREAD_EQUALITY' : !legacyOkay ? 'INDEPENDENT_ORIGINAL_REGRESSION_FAILED' : null;
  if (value.passed) assert(!value.error,fail('PASS_WITH_ERROR'));
  else assert(value.error?.message?.startsWith(firstFailure),fail('UNRELATED_DRIVER_FAILURE'));
  const missingPredicates = [...reconstructed.missingPredicates,
    ...(!legacyOkay ? [{rowId:'legacy',predicate:'independent original regression PASS'}] : [])];
  // Recheck approval-bound inputs after consuming all raw files. Historical
  // source status is observational; the executed frozen source never changes.
  staleSources.length = 0;
  for (const row of value.sourceInputs) {
    verify({...row,path:path.join(repo,row.path)},repo);
    const live=path.join(currentRepo,row.path);
    if(!fs.existsSync(live)||digest(live)!==row.sha256) staleSources.push(row.path);
  }
  for(const row of value.toolArtifacts) verify(row);
  for(const row of [receiptPin,value.raw,value.mapping,...value.generated,...value.nativeArtifacts]) verify(row);
  if(sourceMode==='current') assert.deepEqual(staleSources,[],fail('CURRENT_SOURCE_STALE'));
  const allowAcceptance = value.passed && sourceMode === 'current' && staleSources.length === 0 && missingPredicates.length === 0;
  return {verified:true,acceptance:allowAcceptance,allowAcceptance,
    status:value.passed?'CURRENT_TYPED_ASYNC_REQUEST_PREDICATES_SATISFIED':'CURRENT_TYPED_ASYNC_REQUEST_FAIL',
    currentSourceStatus:staleSources.length?'STALE':'CURRENT',sourceMode,staleSources,
    fullPersistentAcceptance:false,summary:reconstructed.summary,missingPredicates,ordered:reconstructed.ordered,
    result:receiptPin,raw:value.raw,mapping:value.mapping,legacy:{status:oldRun.status,raw:oldRun.raw,independentlyExecuted:true},
    checked:{sources:sourceSeen.size,tools:toolSeen.size,compilerGraphs:graphCounts,generated:value.generated.length,originalPredicates:72},
    boundary:'Completed original files only; frozen historical evidence cannot authorize current-source acceptance. No installed Steam/Loader, real browser/physical sleep, complete parent lifecycle or power claim.'};
}

/** Consume the registered global wrapper by its externally approved pointer pin.
 * Exact copies of all four published JSON files must match the originals.
 */
export function verifyTypedAsyncRequestOriginalRun(originalRunPin, options) {
  assert(originalRunPin && /^[a-f0-9]{64}$/.test(originalRunPin.sha256),fail('ORIGINAL_RUN_PIN_REQUIRED'));
  assert.equal(digest(originalRunPin.path),originalRunPin.sha256,fail('ORIGINAL_RUN_CHANGED'));
  const pointer = read(originalRunPin.path), caller = path.dirname(originalRunPin.path);
  assert.equal(pointer.rawVerdictPreserved,true); assert(/^[a-f0-9]{64}$/.test(pointer.sourceResult));
  samePath(pointer.root,options.evidenceRoot,fail('ORIGINAL_RUN_ROOT'));
  const resultPin = {path:path.join(pointer.root,'result.json'),sha256:pointer.sourceResult};
  if (options.receiptPin) { samePath(options.receiptPin.path,resultPin.path,fail('POINTER_RESULT')); assert.equal(options.receiptPin.sha256,resultPin.sha256); }
  for (const name of ['result.json','native-result.json','ORDERED-MAPPING.json','LEGACY-RESULT.json'])
    assert.equal(digest(path.join(caller,name)),digest(path.join(pointer.root,name)),fail('PUBLIC_COPY:')+name);
  const verified = validateTypedAsyncRequestParentReceipt(read(resultPin.path),{...options,receiptPin:resultPin});
  return {...verified,originalRun:originalRunPin,publicCopiesVerified:4};
}
// One same-parent legacy producer may satisfy the original parent and V2 coverage.
// The returned row is a reference, never a fabricated execution or a V1 verdict upgrade.
export function typedLegacyEnvironment(workRoot, inherited = process.env) {
  const native = selectedNativeTools().native;
  const env = Object.fromEntries(Object.entries(inherited).map(([name,value]) => [name.toUpperCase(),value]));
  env.PATH = path.dirname(native.compiler)+';'+inherited.SystemRoot+'/System32';
  env.INCLUDE = native.include.join(';'); env.LIB = native.lib.join(';');
  for (const name of ['CL','_CL_','LINK','_LINK_']) env[name]='';
  for (const name of Object.keys(env)) if (name.startsWith('YMCC_BINDING_') || name.startsWith('YMCC_DECKY_') || name==='YMCC_TYPED_ASYNC_TELEMETRY') delete env[name];
  env.TEMP=path.join(workRoot,'t'); env.TMP=env.TEMP;
  return env;
}
export function typedLegacyEnvironmentIdentity(env,workRoot) {
  const expected=path.join(workRoot,'t');
  samePath(env.TEMP,expected,fail('SHARED_TEMP')); samePath(env.TMP,expected,fail('SHARED_TMP'));
  // Only the two private scratch-directory values are normalized. All other
  // inherited and explicitly selected environment names/values remain bound.
  const values=Object.keys(env).sort().map(name=>[name,['TEMP','TMP'].includes(name)?'@OWNED_TEMP':env[name]]);
  return {kind:'exact-native-environment-with-owned-temp-v1',sha256:hash(Buffer.from(JSON.stringify(values))),names:values.map(row=>row[0])};
}
export function validateTypedLegacySharedReference(referencePin, {
  repo,sourcePins,toolPins,expectedContext,consumerStartedAt,consumerWorkRoot,requireImmediateParent=false
}) {
  const label=name=>fail('LEGACY_SHARED_'+name), verifiedFiles=new Map();
  assert(sourcePins instanceof Map && toolPins instanceof Map,label('PREBINDING'));
  assert(expectedContext && expectedContext.invocation && expectedContext.v1,label('CURRENT_CONTEXT_REQUIRED'));
  const context=expectedContext,owner=context.invocation,v1=context.v1;
  assert(/^[a-f0-9-]{36}$/.test(owner.id??''),label('INVOCATION_ID'));
  integer(owner.pid,label('PARENT_PID'),1);samePath(owner.repo,repo,label('REPO'));
  const epoch=value=>{const result=Date.parse(value);assert(Number.isFinite(result),label('TIME'));return result;};
  const parentStarted=epoch(owner.startedAt),consumerStarted=epoch(consumerStartedAt);
  assert(parentStarted<=consumerStarted,label('INVOCATION_ORDER'));
  if(requireImmediateParent) assert.equal(owner.pid,process.ppid,label('IMMEDIATE_PARENT'));
  function verify(row,scope) {
    assert(row && path.isAbsolute(row.path??'') && /^[a-f0-9]{64}$/.test(row.sha256??''),label('PIN'));
    if(scope) assert(inside(scope,row.path),label('PATH_ESCAPE'));
    const previous=verifiedFiles.get(key(row.path));
    if(previous){assert.equal(previous.sha256,row.sha256,label('CONFLICTING_PIN'));assert.equal(previous.bytes,row.bytes,label('CONFLICTING_SIZE'));return row;}
    samePath(fs.realpathSync(row.path),row.path,label('REPARSE'));
    assert.equal(digest(row.path),row.sha256,label('FILE_CHANGED:'+row.path));
    integer(row.bytes,label('PIN_BYTES'));assert.equal(fs.statSync(row.path).size,row.bytes,label('FILE_SIZE'));
    verifiedFiles.set(key(row.path),row);return row;
  }
  for(const directory of [repo,owner.evidenceRoot,v1.evidenceRoot,v1.workRoot,consumerWorkRoot]) {
    assert(path.isAbsolute(directory),label('ABSOLUTE_ROOT'));samePath(fs.realpathSync(directory),directory,label('ROOT_REPARSE'));
  }
  assert(!inside(v1.workRoot,consumerWorkRoot)&&key(v1.workRoot)!==key(consumerWorkRoot),label('DISTINCT_WORKSPACE'));
  verify(referencePin,owner.evidenceRoot);
  samePath(referencePin.path,path.join(owner.evidenceRoot,'LEGACY-CANCEL-SHARED.json'),label('REFERENCE_PATH'));
  const reference=read(referencePin.path);
  assert.deepEqual(reference,{schemaVersion:1,kind:'current-parent-v1-legacy-reference',context},label('REFERENCE_CONTEXT'));
  verify(v1.result,v1.evidenceRoot);samePath(v1.result.path,path.join(v1.evidenceRoot,'result.json'),label('RESULT_PATH'));
  verify(v1.process,owner.evidenceRoot);
  samePath(v1.process.path,path.join(owner.evidenceRoot,'processes/diagnostic.typed-async-same-process-v1.json'),label('PROCESS_PATH'));
  const outer=read(v1.process.path),value=read(v1.result.path);validateTypedAsyncParentEnvelope(value);
  assert(!value.auditCandidate,label('OVERLAY_NOT_SHAREABLE'));
  const native=selectedNativeTools().native,expectedNode=key(process.execPath),toolSha=p=>{const row=toolPins.get(key(p));return typeof row==='string'?row:row?.sha256;};
  assert.equal(outer.id,'diagnostic.typed-async-same-process-v1',label('PROCESS_ID'));
  assert.equal(key(outer.program.path),expectedNode,label('NODE_PROGRAM'));verify(outer.program);
  assert.equal(toolSha(outer.program.path),outer.program.sha256,label('NODE_TOOL'));
  assert.deepEqual(outer.arguments,[path.join(repo,DRIVER+'.mjs'),'--workspace-dir',v1.workRoot,'--evidence-dir',v1.evidenceRoot],label('OUTER_ARGV'));
  samePath(outer.cwd,repo,label('OUTER_CWD'));integer(outer.pid,label('PRODUCER_PID'),1);
  assert.equal(outer.originalBudgetMs,135000,label('OUTER_ORIGINAL_BUDGET'));
  assert(outer.timeoutMs>0&&outer.timeoutMs<=135000&&outer.elapsedMs<=outer.timeoutMs,label('OUTER_BUDGET'));
  assert.equal(outer.exitCode,value.passed?0:1,label('V1_VERDICT_PRESERVED'));
  for(const field of ['signal','error']) assert.equal(outer[field],null,label('OUTER_'+field));
  assert.equal(outer.timedOut,false,label('OUTER_TIMEOUT'));assert.equal(outer.outputTruncated,false,label('OUTER_TRUNCATED'));
  assert(parentStarted<=epoch(outer.startedAt)&&epoch(outer.startedAt)<=epoch(value.startedAt),label('PRODUCER_START'));
  assert(epoch(value.startedAt)<=epoch(value.finishedAt)&&epoch(value.finishedAt)<=epoch(outer.finishedAt)&&epoch(outer.finishedAt)<=consumerStarted,label('COMPLETED_BEFORE_CONSUMER'));
  for(const channel of ['stdout','stderr']) {
    samePath(outer[channel].path,path.join(owner.evidenceRoot,'processes',outer.id+'.'+channel+'.bin'),label('OUTER_LOG'));
    verify(outer[channel],owner.evidenceRoot);
  }
  const legacy=value.legacyRegression,old=path.join(v1.workRoot,'l'),image=path.join(old,'legacy.exe');
  assert.equal(legacy.status,'PASS',label('LEGACY_NOT_PASS'));assert.equal(legacy.naturalExit,0,label('LEGACY_EXIT'));
  assert.deepEqual(read(path.join(v1.evidenceRoot,'LEGACY-RESULT.json')),legacy,label('ORIGINAL_LEGACY_RECEIPT'));
  assert.deepEqual(legacy.environmentIdentity,typedLegacyEnvironmentIdentity(typedLegacyEnvironment(consumerWorkRoot),consumerWorkRoot),label('ENVIRONMENT_IDENTITY'));
  assert.deepEqual(read(path.join(v1.evidenceRoot,'SOURCE-PINS.json')),value.sourceInputs,label('SOURCE_PRECOMPILE_RECEIPT'));
  assert.deepEqual(read(path.join(v1.evidenceRoot,'TOOL-PINS.json')),value.toolArtifacts,label('TOOL_PRECOMPILE_RECEIPT'));
  const producerTools=new Map(value.toolArtifacts.map(row=>[key(row.path),row]));assert.equal(producerTools.size,value.toolArtifacts.length,label('DUPLICATE_TOOL'));
  const sourceByPath=new Map();
  for(const row of value.sourceInputs) {
    assert(typeof row.path==='string'&&!path.isAbsolute(row.path)&&!row.path.includes('\\')&&row.path.split('/').every(part=>part&&part!=='.'&&part!=='..'),label('SOURCE_PATH'));
    assert(!sourceByPath.has(row.path),label('DUPLICATE_SOURCE'));sourceByPath.set(row.path,row);
  }
  for(const required of [LEGACY,DRIVER+'.mjs',MODULE+'/typed-async-parent.mjs']) {
    const row=sourceByPath.get(required);assert(row,label('REQUIRED_SOURCE'));
    assert.equal(row.sha256,sourcePins.get(required),label('SOURCE_PREBOUND:'+required));verify({...row,path:path.join(repo,required)},repo);
  }
  const flags=['/nologo','/std:c++20','/utf-8','/EHsc','/MT','/O2','/DNOMINMAX','/DUNICODE','/D_UNICODE','/I'+path.join(v1.workRoot,'s/native'),'/I'+path.join(v1.workRoot,'s/deps/json'),'/I'+path.join(v1.workRoot,'s/tools')];
  const libraries=['advapi32.lib','user32.lib','userenv.lib','winhttp.lib','ws2_32.lib','bcrypt.lib','shell32.lib'];
  const expectedArgs=[ [...flags,path.join(v1.workRoot,'s',LEGACY),'/sourceDependencies',path.join(old,'d.json'),'/Fo'+path.join(old,'p.obj'),'/Fe'+image,'/link',...libraries], [path.join(old,'binding-fixtures')] ];
  const executions=value.executions.slice(0,2);
  for(const [index,row] of executions.entries()) {
    assert.deepEqual(read(path.join(v1.evidenceRoot,row.id+'.process.json')),row,label('ORIGINAL_PROCESS'));
    assert.deepEqual(row.args,expectedArgs[index],label('ARGUMENTS'));samePath(row.cwd,old,label('CWD'));
    samePath(row.program.path,index===0?native.compiler:image,label('PROGRAM'));verify(row.program,index===1?v1.workRoot:undefined);
    if(index===0) assert.equal(toolSha(row.program.path),row.program.sha256,label('COMPILER_PREBOUND'));
    assert(epoch(value.startedAt)<=epoch(row.startedAt)&&epoch(row.startedAt)<=epoch(row.finishedAt)&&epoch(row.finishedAt)<=epoch(value.finishedAt),label('ACTUAL_PROCESS_TIME'));
    assert.equal(row.exitCode,0,label('NATURAL_SUCCESS'));
    for(const channel of ['stdout','stderr']) {
      samePath(row[channel].path,path.join(v1.evidenceRoot,row.id+'.'+channel+'.log'),label('LOG_PATH'));verify(row[channel],v1.evidenceRoot);
    }
  }
  assert.deepEqual(legacy.compile,executions[0],label('COMPILE_RECEIPT'));
  const graphPin=legacy.compilerGraph;verify(graphPin,v1.workRoot);samePath(graphPin.path,path.join(old,'d.json'),label('GRAPH_PATH'));
  assert.equal(graphPin.allDeclared,true);assert.equal(graphPin.osLoadedModuleGraph,false);
  const graph=read(graphPin.path);assert.equal(graph.Version,'1.2');samePath(graph.Data.Source,path.join(v1.workRoot,'s',LEGACY),label('GRAPH_SOURCE'));
  const inputs=[graph.Data.Source,...graph.Data.Includes];assert.equal(inputs.length,graphPin.inputs,label('GRAPH_COUNT'));
  for(const file of inputs) {
    if(inside(path.join(v1.workRoot,'s'),file)) {
      const relative=path.relative(path.join(v1.workRoot,'s'),file).replaceAll('\\','/'),row=sourceByPath.get(relative);
      assert(row,label('UNDECLARED_SOURCE:'+relative));assert.equal(sourcePins.get(relative),row.sha256,label('CURRENT_SOURCE:'+relative));
      verify({...row,path:path.join(repo,relative)},repo);verify({...row,path:file},v1.workRoot);
    } else {
      const row=producerTools.get(key(file));assert(row,label('UNDECLARED_TOOL'));
      assert.equal(toolSha(file),row.sha256,label('TOOL_PREBOUND'));verify({...row,path:file});
    }
  }
  verify(legacy.raw,v1.workRoot);samePath(legacy.raw.path,path.join(old,'binding-cancel-results.json'),label('RAW_PATH'));
  const raw=read(legacy.raw.path);assert.deepEqual(raw,legacy.rawValue,label('RAW_VALUE'));assert.deepEqual(raw,read(executions[1].stdout.path),label('RAW_STDOUT'));
  assert.deepEqual(raw.cases.map(row=>row.kind),['http-silent','ws-silent'],label('EXACT_CASES'));
  assert.equal(raw.ok,true);assert.equal(raw.realSteamActions,0);assert.equal(raw.officialLoaderExecuted,false);
  for(const row of raw.cases) {
    assert.equal(row.deadlineMs,1500);integer(row.shutdownMs,label('SHUTDOWN_MS'));assert(row.shutdownMs<1500,label('SHUTDOWN_DEADLINE'));
    for(const field of ['ok','bindingReturned','requestCallbackOwnersReleased','ownedChildExitObserved','offSurvivedLateRequests']) assert.equal(row[field],true,label(field));
    assert.equal(row.bindingReason,'mirror-bootstrap-canceled',label('BINDING_REASON'));
  }
  // Recheck the producer's actual pins after consumption; no rewritten historical receipt.
  for(const row of verifiedFiles.values()) assert.equal(digest(row.path),row.sha256,label('CHANGED_DURING_CONSUMPTION'));
  return {status:'SHARED_REFERENCE',producerStatus:'PASS',executionKind:'SHARED_REFERENCE',executedThisRun:false,actualPassedThisRun:false,
    source:LEGACY,historicalResultsReclassified:false,naturalExit:0,reference:referencePin,context,
    raw:legacy.raw,rawValue:raw,environmentIdentity:legacy.environmentIdentity,compilerGraph:graphPin,
    producerResult:v1.result,producerProcess:v1.process,producerExecutionIds:executions.map(row=>row.id),compilerGraphInputs:inputs.length};
}
