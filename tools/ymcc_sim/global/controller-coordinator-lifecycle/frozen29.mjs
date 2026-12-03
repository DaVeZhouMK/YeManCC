import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { observeTerminal22, observeRegisteredFrozen29Batch, terminal22LifecyclePreparationPins, validateTerminal22LifecycleLayout } from '../controller-coordinator-pipe/r3-terminal22-qualified-observe.mjs';
import { readTerminal29LifecycleBatch, terminal29BatchKind } from '../controller-coordinator-pipe/r3-terminal29-lifecycle-batch-input.mjs';
import { currentLifecycleModePlan } from '../controller-coordinator-pipe/r3-current-run.mjs';
import { TERMINAL_SHARED_INPUT_POWER_MANAGED_CONTRACT, terminalManagedContractFromDeclaration, terminalManagedStageStatus } from '../controller-coordinator-pipe/r3-managed-input-contract.mjs';
import { TERMINAL29_LIFECYCLE_RUNTIME_POLICY } from '../../../fixtures/input_coordinator_lifecycle/settings_mutex_isolation.mjs';

const primary = path.resolve(import.meta.dirname, '../../../..');
const core = path.resolve(primary, '../../../Testing/YMCC');
const workspace = path.join(core, 'Workspace');
const evidence = path.join(core, 'Evidence');
const contract = TERMINAL_SHARED_INPUT_POWER_MANAGED_CONTRACT;
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const same = (left, right) => typeof left === 'string' && typeof right === 'string' && path.resolve(left).toLowerCase() === path.resolve(right).toLowerCase();
function inside(root, file) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || /[\0\r\n]/.test(file)) return false;
  const relative = path.relative(root, file);
  return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
// Windows path stats and descriptor stats may report different volume IDs.
const sameFileState = (a, b) => a.isFile() && b.isFile() && (process.platform === 'win32' || a.dev === b.dev) &&
  a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
function checkPayload(file, expected, initial, buffer) {
  const changed = `frozen lifecycle member changed: ${file}`;
  assert(initial.size < BigInt(Number.MAX_SAFE_INTEGER), changed);
  const size = Number(initial.size);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const before = fs.fstatSync(fd, { bigint: true });
    assert(sameFileState(initial, before), changed);
    const digest = createHash('sha256');
    let offset = 0;
    for (;;) {
      // One extra byte detects growth without following a growing file.
      const read = fs.readSync(fd, buffer, 0, Math.min(buffer.length, size - offset + 1), null);
      if (!read) break;
      offset += read;
      assert(offset <= size, changed);
      digest.update(buffer.subarray(0, read));
    }
    const after = fs.fstatSync(fd, { bigint: true });
    const current = fs.lstatSync(file, { bigint: true });
    assert(offset === size && sameFileState(before, after) && sameFileState(after, current) && same(fs.realpathSync.native(file), file), changed);
    assert.equal(digest.digest('hex'), expected, changed);
  } finally {
    fs.closeSync(fd);
  }
}
function ownedMember(scope, ref, json = false, buffer) {
  assert(ref && inside(scope, ref.path) && digest(ref.sha256), 'exact frozen lifecycle member within candidate owner required');
  const file = path.resolve(ref.path), stat = fs.lstatSync(file, { bigint: true });
  assert(stat.isFile() && !stat.isSymbolicLink() && same(fs.realpathSync.native(file), file), 'unredirected frozen lifecycle member required');
  if (buffer) {
    checkPayload(file, ref.sha256, stat, buffer);
    return file;
  }
  const bytes = fs.readFileSync(file);
  assert.equal(sha(bytes), ref.sha256, `frozen lifecycle member changed: ${file}`);
  return json ? JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')) : file;
}

export function frozen29ManagedCaptureOrigin(prepared, layout, { build, owner, source, manifest, tools, snapshot }) {
  assert(layout.manifestSha256 === manifest.sha256, 'frozen lifecycle capture hash differs from pinned preparation');
  if (!prepared.continuedFromCapture && prepared.preparationStage !== 'resume-frozen-managed') {
    assert(prepared.adoptedCapture?.manifestSha256 === manifest.sha256 &&
      prepared.adoptedCapture?.nodeBindingSha256 === tools.sha256, 'frozen lifecycle capture hash differs from pinned preparation');
    return null;
  }
  const origin = prepared.continuedFromCapture;
  assert(prepared.preparationStage === 'resume-frozen-managed' && prepared.sourceCopiesThisRun === 0 && !prepared.adoptedCapture &&
    same(origin?.path, path.join(build, 'PREPARATION.json')), 'frozen lifecycle requires the same-owner original capture receipt');
  const captured = ownedMember(build, origin, true);
  assert(captured.schemaVersion === 1 && captured.status === 'SOURCE_CAPTURED_NOT_COMPILED' && captured.preparationStage === 'capture' &&
    captured.managedInputContract === contract && captured.sourceCaptureOnly === true && captured.managedBuiltThisRun === false &&
    captured.managed === undefined && captured.batchAfter === undefined && captured.errors?.length === 0 &&
    ['sourceApprovalGranted', 'publicRuntimeAccepted', 'normalHostMainExecuted', 'realSdkLoaded', 'deviceIo'].every(key => captured[key] === false) &&
    same(captured.primaryRoot, primary) && same(captured.workspaceRoot, owner) && same(captured.sourceRoot, source) &&
    same(captured.authorizedBuildRoot, build) && captured.layoutMode === 'G_CORE_WORKSPACE_OWNER' &&
    same(captured.layout?.path, prepared.layout?.path) && captured.layout?.sha256 === prepared.layout?.sha256,
  'frozen lifecycle original capture receipt does not bind the resumed preparation');
  const readback = prepared.captureReadback, count = snapshot.copyVerifiedFiles;
  assert(Number.isSafeInteger(count) && count > 0 && captured.capture?.status === 'PASS' &&
    same(captured.capture.manifestFile, manifest.path) && captured.capture.copyVerifiedFiles === count &&
    captured.nodeBinding?.status === 'PASS' && same(captured.nodeBinding.path, tools.path) &&
    readback?.status === 'FROZEN_SOURCE_VERIFIED' && readback.created === 'PASS' && readback.fileCount === count,
  'frozen lifecycle resumed capture lacks original snapshot and Node binding proof');
  return origin;
}

export function frozen29LifecycleRegistration(repo, file, declarationSha, manifestSha) {
  assert(same(repo, primary), 'frozen lifecycle requires the trusted fixture primary');
  assert(digest(declarationSha) && digest(manifestSha), 'exact frozen lifecycle declaration and capture hashes required');
  const input = { path: file, sha256: declarationSha };
  const declaration = ownedMember(workspace, input, true);
  if (declaration.kind === terminal29BatchKind) {
    const batch = readTerminal29LifecycleBatch({ declaration, inputFile: file, repo, workspace, evidence,
      originalRoles: [...new Set(currentLifecycleModePlan().map(row => row.role))], frozenManifestSha: manifestSha });
    const layout = validateTerminal22LifecycleLayout(batch.layout, repo);
    return { input, manifestSha, artifactInputs: [file, process.execPath, ...batch.inputs.map(row => row.path)],
      build: layout.authorizedBuildRoot, source: layout.sourceRoot };
  }
  assert.equal(terminalManagedContractFromDeclaration(declaration.kind)?.id, contract, 'frozen lifecycle requires the original Terminal29 roles');
  const roles = terminal22LifecyclePreparationPins(declaration), artifacts = new Set([path.resolve(file), process.execPath]);
  const roleArtifacts = [];
  let shared;
  for (const row of roles) {
    const native = ownedMember(workspace, row, true);
    assert(native.status === terminalManagedStageStatus('native', contract) && native.managedInputContract === contract && native.role === row.role &&
      native.runtimeReusePolicy === TERMINAL29_LIFECYCLE_RUNTIME_POLICY && native.managedAdmissions === 29 && native.nativeExecuted === false && native.publicRuntimeAccepted === false,
    'frozen lifecycle requires the original completed native role');
    if (!shared) {
      const prepared = ownedMember(workspace, native.preparation, true);
      const layout = ownedMember(workspace, prepared.layout, true);
      const validated = validateTerminal22LifecycleLayout(layout, primary);
      const { authorizedBuildRoot: build, sourceRoot: source, workspaceRoot: owner } = validated;
      assert(inside(workspace, owner) && inside(build, file) && inside(build, native.preparation.path) && inside(build, prepared.layout.path), 'frozen lifecycle declaration and preparation must share the core build owner');
      assert(prepared.status === terminalManagedStageStatus('managed', contract) && prepared.managedInputContract === contract &&
        prepared.frozenSourceOnly === true && prepared.currentPrimaryAccepted === false && prepared.publicRuntimeAccepted === false &&
        prepared.managedBuiltThisRun === true && prepared.managedMemberCount === 29 && prepared.terminalCleanupCompiledExactlyOnce === true &&
        same(prepared.sourceRoot, source), 'frozen lifecycle requires the original frozen Managed29 preparation');
      const manifest = { path: path.join(source, '.ymcc-source-snapshot/manifest.json'), sha256: manifestSha };
      const tools = { path: path.join(source, '.ymcc-source-snapshot/node-tools-binding.json'), sha256: layout.nodeBindingSha256 };
      const snapshot = ownedMember(source, manifest, true), binding = ownedMember(source, tools, true);
      assert(snapshot.status === 'PASS' && same(snapshot.sourceRoot, primary) && same(snapshot.snapshotRoot, source) &&
        binding.status === 'PASS' && same(binding.sourceRoot, primary) && same(binding.snapshotRoot, source) && binding.expectedSnapshotManifestSha256 === manifestSha,
      'frozen lifecycle manifest or tool binding belongs to another capture');
      const origin = frozen29ManagedCaptureOrigin(prepared, layout, { build, owner, source, manifest, tools, snapshot });
      if (origin) artifacts.add(origin.path);
      const authority = prepared.batchAfter;
      assert(authority?.status === 'AUTHORITY_STABLE' && authority.fullSourceVerificationCalls === 2 && authority.currentConsumerAccepted === false &&
        authority.source?.snapshotIntegrityVerified === true && authority.source.manifestSha256 === manifestSha && same(authority.source.snapshotRoot, source),
      'frozen lifecycle requires stable original Managed29 authority');
      const managed = { path: prepared.managed.manifestPath, sha256: prepared.managed.manifestSha256 };
      const managedManifest = ownedMember(build, managed, true);
      assert(managedManifest.status === 'BUILT' && managedManifest.managedInputContract === contract && managedManifest.managedInputCount === 29 &&
        managedManifest.terminalCleanupCompiled === true && managedManifest.fixtureExecuted === false, 'frozen lifecycle requires actual compile-only Managed29 manifest');
      for (const member of [native.preparation, prepared.layout, managed, manifest, tools]) artifacts.add(member.path);
      shared = { build, source, prepared: native.preparation };
    } else {
      assert(same(native.preparation?.path, shared.prepared.path) && native.preparation.sha256 === shared.prepared.sha256, 'frozen lifecycle roles must share exact Managed29 preparation');
    }
    const authority = native.batchAfter;
    assert(inside(shared.build, row.path) && same(native.sourceRoot, shared.source) && native.native?.status === 'COMPILED_NOT_EXECUTED' &&
      authority?.status === 'AUTHORITY_STABLE' && authority.fullSourceVerificationCalls === 2 && authority.currentConsumerAccepted === false &&
      authority.source?.snapshotIntegrityVerified === true && authority.source.manifestSha256 === manifestSha && same(authority.source.snapshotRoot, shared.source),
    'frozen lifecycle role belongs to another capture or lacks original compile authority');
    roleArtifacts.push([row.path, [native.native.exe, native.native.sourceManifest, native.compilerLedger]]);
  }
  // Reject a mixed role set before reading any of its compiled payloads.
  const roleBuffer = Buffer.allocUnsafe(1024 * 1024);
  for (const [file, members] of roleArtifacts) {
    artifacts.add(file);
    for (const member of members) artifacts.add(ownedMember(shared.build, member, false, roleBuffer));
  }
  ownedMember(shared.build, shared.prepared);
  return { input: { ...input, path: path.resolve(file) }, manifestSha, artifactInputs: [...artifacts], ...shared };
}

export async function observeRegisteredFrozen29Lifecycle(repo, input, root, manifestSha) {
  assert(same(repo, primary), 'frozen lifecycle requires the trusted fixture primary');
  assert(digest(input.sha256) && digest(manifestSha), 'exact frozen lifecycle declaration and capture hashes required');
  const batch = ownedMember(workspace, input, true).kind === terminal29BatchKind;
  assert(inside(evidence, root) && !fs.existsSync(root), 'fresh core evidence required for frozen lifecycle');
  const parent = path.dirname(root);
  assert(same(fs.realpathSync.native(parent), parent), 'unredirected frozen lifecycle evidence required');
  let result, rawDir, registeredDeclaration;
  if (batch) {
    // The observer verifies the batch before reserving the evidence directory.
    rawDir = path.join(root, 'original');
    registeredDeclaration = { path: path.resolve(input.path), sha256: input.sha256 };
    result = await observeRegisteredFrozen29Batch(input.path, rawDir, input.sha256, manifestSha);
  } else {
    const registration = frozen29LifecycleRegistration(repo, input.path, input.sha256, manifestSha);
    registeredDeclaration = registration.input;
    fs.mkdirSync(root);
    const owner = fs.mkdtempSync(path.join(registration.build, 'frozen-observation-'));
    rawDir = path.join(owner, 'run');
    const selected = fs.readFileSync(registration.input.path);
    assert.equal(sha(selected), input.sha256, 'frozen lifecycle declaration changed before observation');
    const selectedFile = path.join(owner, 'declaration.json');
    fs.writeFileSync(selectedFile, selected, { flag: 'wx' });
    result = await observeTerminal22(['--lifecycle-preparations', selectedFile, '--out', rawDir]);
  }
  const rawFile = path.join(rawDir, 'OBSERVATION.json'), raw = fs.readFileSync(rawFile);
  const passed = result.execution?.exitCode === 0 && result.originalPlanComplete === true && result.postInputsStable === true &&
    result.sourceBefore?.manifestSha256 === manifestSha && result.sourceAfter?.manifestSha256 === manifestSha && result.inputDeclaration?.sha256 === input.sha256;
  const receipt = { ...result, passed, registeredDeclaration, frozenSourceOnly: true, currentPrimaryAccepted: false, publicRuntimeAccepted: false,
    originalObservation: { path: rawFile, bytes: raw.length, sha256: sha(raw) } };
  fs.writeFileSync(path.join(root, 'result.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  if (!passed) process.exitCode = 1;
  return receipt;
}
