// Actual CCD bridge and settings repository, with memory-only IPC.
import assert from 'node:assert/strict';
import 'vue'; // Initialize Vue before the mock shell installs its minimal document.
import './mock-shell';
import { captureSharedPowerPublicationPermit, onSharedPowerLifecycle } from '../src/bridge/powerLifecycleState';
import { emitMockIpcEvent, holdMockIpcReply } from './mock-shell';
import * as repo from '../src/bridge/settingsRepository';
import { ccdOptions, ccdState, refreshCcdRuntime, restoreRememberedCcdMode, retryCurrentCcd, selectCcdMode, watchCcdSettingsTopology, watchRememberedCcdStartup } from '../src/bridge/ccdRuntime';

async function main() {
  const original = repo.normalizeSettings({ cpu: { autostart: { ccd: { enabled: true, mode: 1 } }, lock: { ac: 80 } } });
  let content = JSON.stringify(original), revision = 1, activeMode: number | null = null;
  let refuseSave = false, refusal: string | undefined, allowWrites = true, publication = 1, leaseOffset = 0, topologyAvailable = true;
  let startupTopologyFailure: string | undefined;
  let topologyReads = 0;
  let topologyFault: unknown, receiptFault: unknown;
  let settingsReadFault: 'metadata-read-failed' | 'content-read-failed' | undefined;
  let mainSettingsReads = 0;
  let settingsWriteAttempts = 0;
  let replaceBeforeCommit: number | undefined;
  const submittedLeases: unknown[] = [];
  const modes: number[] = [], saved: number[] = [];
  const currentGeneration = () => activeMode === null ? 0 : Math.max(1, modes.length + leaseOffset);
  const origins: Array<string | undefined> = [];
  const power = () => ({
    known: true, phase: 'ready', generation: 1, suspendSerial: 0,
    observedNotificationSequence: 0, notificationPending: false, publicationRevision: publication, hardwareWritesAllowed: allowWrites,
  });
  const ready = () => emitMockIpcEvent('power.lifecycleChanged', power());
  Object.assign(globalThis, {
    __mockShellDryRun: true,
    __mockIpcResponder(cmd: string, args: any) {
      if (cmd === 'power.lifecycle') return power();
      if (cmd === 'settings.read') {
        if (args.path !== repo.SETTINGS_FILE) return { content: '', stamp: 'missing' };
        mainSettingsReads++;
        if (settingsReadFault === 'metadata-read-failed') {
          return { content: '', stamp: 'unreadable-32', unchanged: false, readFault: settingsReadFault, win32Error: 32 };
        }
        if (settingsReadFault === 'content-read-failed') {
          return { content: '', stamp: `${revision}:unreadable`, unchanged: false, readFault: settingsReadFault };
        }
        return { content, stamp: String(revision) };
      }
      if (cmd === 'fs.exists') {
        if (args.path !== repo.SETTINGS_FILE) return false;
        if (settingsReadFault === 'metadata-read-failed') {
          mainSettingsReads++;
          throw Error('fixture settings metadata read failed');
        }
        return true;
      }
      if (cmd === 'fs.readTextFile' && args.path === repo.SETTINGS_FILE) {
        if (args.powerScope) {
          assert.deepEqual(args.powerScope, [1, 0, 0]);
          assert.equal(args.powerPublicationRevision, publication);
          mainSettingsReads++;
        }
        if (settingsReadFault === 'content-read-failed') throw Error('fixture settings content read failed');
        return content;
      }
      if (cmd === 'settings.write') {
        settingsWriteAttempts++;
        assert.equal(args.path, repo.SETTINGS_FILE);
        assert.deepEqual(args.powerScope, [1, 0, 0]);
        assert.equal(args.powerPublicationRevision, publication);
        if (refuseSave) return { ok: false, error: 'memory write refused' };
        submittedLeases.push(args.expectedCcdLease);
        if (replaceBeforeCommit !== undefined) {
          activeMode = replaceBeforeCommit;
          ++leaseOffset;
          content = JSON.stringify({ ...original, cpu: { ...original.cpu, ccdMode: activeMode } });
          revision++;
        }
        if (args.expectedCcdLease?.generation !== currentGeneration() ||
            args.expectedCcdLease.mode !== (activeMode ?? 0)) return {ok:false,reason:'ccd-lease-changed',content:''};
        content = args.content;
        saved.push(JSON.parse(content).cpu.ccdMode);
        return { ok: true, content, stamp: String(++revision) };
      }
      if (cmd === 'cpu.topology') topologyReads++;
      if (cmd === 'cpu.topology' && topologyFault !== undefined && process.argv[3] === 'probe-null') return null;
      const missingProof = startupTopologyFailure === 'core_architecture_unknown' || startupTopologyFailure === 'cpuid_sampling_unavailable';
      if (cmd === 'cpu.topology' && startupTopologyFailure && !missingProof) return {
        supported: false, available: false, reason: 'fewer_than_two_domains',
        performanceReason: startupTopologyFailure, l3Domains: startupTopologyFailure === 'single_active_ccd' ? 1 : 0,
      };
      if (cmd === 'cpu.topology') return {
        supported: true, available: topologyAvailable, performanceSupported: !missingProof,
        performanceReason: startupTopologyFailure, multiCcdConfirmed: !missingProof,
        coreArchitectureDetected: startupTopologyFailure !== 'core_architecture_unknown', heterogeneous: false, operation: 'process_affinity',
        mechanism: 'fixture', effectScope: 'fixture', physicalCcdPowerOff: false, topologySource: 'fixture',
        l3Domains: 2, logical: 16, physical: 8, ccdMasks: ['ff', 'ff00'],
        domains: [{ index: 1, mask: 'ff', logical: 8 }, { index: 2, mask: 'ff00', logical: 8 }],
        lease: topologyFault !== undefined ? topologyFault : { owner: 'fixture', active: activeMode !== null, mode: activeMode ?? 0, generation: currentGeneration() },
      };
      if (cmd === 'cpu.setCcdMode') {
        assert.deepEqual(args.powerScope, [1, 0, 0]);
        assert.equal(args.powerPublicationRevision, publication);
        modes.push(args.mode);
        origins.push(args.origin);
        if (refusal === 'rejected') return { ok: false, error: 'fixture rejection' };
        activeMode = args.mode;
        if (refusal === 'lost-ack') return { ok: true };
        return {
          ...(receiptFault === undefined ? {} : { lease: receiptFault }),
          ok: true, accepted: true, requestId: `fixture-${modes.length}`, generation: modes.length + leaseOffset,
          mode: args.mode, operation: 'process_affinity', mechanism: 'fixture', effectScope: 'fixture',
          physicalCcdPowerOff: false, targetMask: 'ff', applicationState: refusal ?? 'applied', applied: !refusal,
          affected: { attempted: 1, verified: refusal ? 0 : 1, openFailed: 0, setFailed: 0, verifyFailed: 0 },
        };
      }
      throw Error(`Unexpected fixture IPC: ${cmd}`);
    },
  });
  repo.setSettingsDirectory('Q:\YMCC-CCD-MEMORY');
  const stop = onSharedPowerLifecycle(() => {});
  ready();
  assert.ok(captureSharedPowerPublicationPermit(), 'fixture requires an admitted power publication');
  const existing = Number(process.argv[2]);
  if (Number.isInteger(existing)) { content = JSON.stringify({ ...original, cpu: { ...original.cpu, ccdMode: existing } }); revision++; }
  const scenario = process.argv[3];
  if (scenario?.startsWith('probe-')) {
    const drain = () => new Promise<void>(resolve => setImmediate(resolve));
    const good = { owner: 'fixture', active: true, mode: 1, generation: 1 };
    const faults: Record<string, unknown> = {
      'probe-no-lease': null,
      'probe-recovered-active': null,
      'probe-recovered-all': null,
      'probe-still-invalid': null,
      'probe-inactive-generation': { ...good, active: false, mode: 0 },
      'probe-inactive-mode': { ...good, active: false },
      'probe-invalid-generation': { ...good, generation: 0 },
      'probe-unknown-domain': { ...good, mode: 3 },
      'probe-null': null,
    };
    assert.ok(Object.hasOwn(faults,scenario));
    topologyFault = faults[scenario];
    const unwatch = watchRememberedCcdStartup(() => true);
    try {
      await drain();
      assert.equal(ccdState.savedMode, 2);
      assert.deepEqual(modes, [], 'an inconsistent topology must not authorize a write');
      assert.equal(ccdState.capability?.available, false);
      if (scenario !== 'probe-still-invalid') topologyFault = undefined;
      if (scenario === 'probe-recovered-active') activeMode = 1;
      if (scenario === 'probe-recovered-all') activeMode = 0;
      const expected = activeMode === null && topologyFault === undefined ? [2] : [];
      await refreshCcdRuntime();
      await drain();
      assert.deepEqual(modes, expected, 'restore only after recovery and without replacing a live selection');
      assert.deepEqual(origins, expected.map(() => 'startup-restore'));
      await refreshCcdRuntime();
      await drain();
      assert.deepEqual(modes, expected);
      assert.equal(JSON.parse(content).cpu.ccdMode,2);
      assert.deepEqual(saved, []);
    } finally { unwatch(); }
  } else if (scenario === 'receipt-confirmed') {
    await refreshCcdRuntime();
    for (const [i, mode] of [1, 0].entries()) {
      receiptFault = { owner: 'native.ccd', active: true, mode, generation: i+1 };
      assert.equal(await selectCcdMode(mode),true);
      await refreshCcdRuntime();
      assert.equal(ccdState.receipt?.lease?.mode,mode);
      assert.equal(ccdState.savedMode,mode);
      assert.equal(retryCurrentCcd.value,false);
    }
    assert.deepEqual(saved,[1,0]);
  } else if (['receipt-wrong-mode','receipt-wrong-generation','receipt-inactive'].includes(scenario)) {
    await refreshCcdRuntime();
    const lease = { owner: 'fixture', active: true, mode: 1, generation: 1 };
    receiptFault = scenario === 'receipt-wrong-mode' ? {...lease,mode:2} :
      scenario === 'receipt-wrong-generation' ? {...lease,generation:2} : {...lease,active:false};
    assert.equal(await selectCcdMode(1),false);
    assert.deepEqual(modes,[1]);
    assert.equal(settingsWriteAttempts,0);
    assert.equal(JSON.parse(content).cpu.ccdMode,2);
    assert.equal(ccdState.receipt,null);
  } else if (scenario === 'transient-probe-after-restore') {
    await restoreRememberedCcdMode(() => true);
    assert.equal(ccdState.mode, 2);
    const receipt = ccdState.receipt;
    startupTopologyFailure = 'cache_read_failed';
    await refreshCcdRuntime();
    assert.equal(ccdState.capability?.available, false);
    assert.equal(ccdState.mode, 2, 'a failed topology read is not a confirmed all-core selection');
    assert.equal(ccdState.receipt, receipt);
    assert.equal(await selectCcdMode(0), false);
    startupTopologyFailure = undefined;
    activeMode = null;
    await refreshCcdRuntime();
    assert.equal(ccdState.mode, 0);
    assert.equal(ccdState.receipt, null);
    assert.equal(ccdState.savedMode, 2);
    assert.deepEqual(modes, [2]);
    assert.deepEqual(saved, []);
  } else if (scenario === 'saved-directory-change') {
    await restoreRememberedCcdMode(() => true);
    assert.deepEqual(modes, [2]);
    assert.equal(retryCurrentCcd.value, false);
    content = JSON.stringify(original);
    revision++;
    repo.setSettingsDirectory('Q:/YMCC-CCD-REPLACEMENT');
    assert.equal(retryCurrentCcd.value, true, 'the prior directory cannot confirm this selection');
    assert.equal(ccdState.savedMode, undefined);
    await selectCcdMode(2);
    assert.deepEqual(saved, [2]);
    assert.deepEqual(modes, [2], 'saving a confirmed live mode must not replay it');
    assert.equal(retryCurrentCcd.value, false);
  } else if (scenario === 'settings-topology-ready') {
    const drain = () => new Promise<void>(resolve => setImmediate(resolve));
    const startBlocked = !process.argv.includes('--hold-ready-topology');
    const startBusy = process.argv.includes('--busy-at-ready');
    const held = startBlocked ? undefined : holdMockIpcReply('cpu.topology');
    if (startBlocked) { allowWrites = false; publication++; ready(); }
    if (startBusy) ccdState.busy = true;
    const unwatch = watchCcdSettingsTopology();
    try {
      await drain();
      assert.equal(topologyReads, 0);
      assert.equal(held?.captured() ?? false, !startBlocked);
      allowWrites = true;
      publication++; ready();
      await drain();
      if (startBusy) {
        assert.equal(topologyReads, 0, 'a committed operation still owns CCD');
        ccdState.busy = false;
        await drain();
      }
      assert.equal(topologyReads, 1, 'new Ready must start a fresh read');
      assert.equal(ccdState.capability?.available, true);
      assert.equal(ccdState.mode, 0, 'default mode is available without a mode change');
      assert.deepEqual(modes, []);
      assert.equal(settingsWriteAttempts, 0);
      held?.release({ supported: false, available: false, reason: 'old topology' });
      ready(); // Duplicate of the same publication.
      await drain();
      assert.equal(topologyReads, 1);
      assert.equal(ccdState.capability?.available, true);
    } finally { unwatch(); }
    publication++; ready();
    await drain();
    assert.equal(topologyReads, 1, 'a closed Settings card must not keep reading');
  } else if (scenario === 'clear-before-startup-read') {
    await refreshCcdRuntime();
    const held = holdMockIpcReply('fs.readTextFile');
    const restoring = restoreRememberedCcdMode(() => true);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.ok(held.captured());
    const oldContent = content;
    const selectable = retryCurrentCcd.value;
    const clear = selectCcdMode(0);
    held.release(oldContent);
    await Promise.all([clear, restoring]);
    assert.equal(selectable, true, 'all cores must be selectable before the saved mode is known');
    assert.deepEqual(modes, []);
    assert.deepEqual(saved, [0]);
    assert.equal(JSON.parse(content).cpu.ccdMode, 0);
    assert.equal(retryCurrentCcd.value, false);
    await restoreRememberedCcdMode(() => true);
    assert.deepEqual(modes, []);
  } else if (scenario === 'retire-startup-settings-read') {
    const drain = () => new Promise<void>(resolve => setImmediate(resolve));
    const beforeContent = process.argv.includes('--before-scoped-read');
    const held = holdMockIpcReply(beforeContent ? 'fs.exists' : 'fs.readTextFile');
    const unwatch = watchRememberedCcdStartup(() => true);
    try {
      await drain();
      assert.ok(held.captured());
      const oldContent = content;
      content = JSON.stringify({ ...original, cpu: { ...original.cpu, ccdMode: 1 } });
      revision++;
      publication++; ready();
      await drain();
      assert.deepEqual(modes, [1], 'new Ready must read the current preference before the old reply');
      assert.equal(mainSettingsReads, 1);
      held.release(beforeContent ? true : oldContent);
      await drain();
      assert.equal(mainSettingsReads, 1, 'a retired read must not fetch the document again');
      assert.deepEqual(modes, [1]);
      assert.equal(ccdState.savedMode, 1);
      assert.equal(settingsWriteAttempts, 0);
    } finally { unwatch(); }
  } else if (scenario === 'retire-topology-probe' || scenario === 'directory-topology-probe') {
    const held = holdMockIpcReply('cpu.topology');
    const old = refreshCcdRuntime();
    assert.ok(held.captured());
    if (scenario === 'directory-topology-probe') repo.setSettingsDirectory('Q:/YMCC-CCD-REPLACEMENT');
    else { publication++; ready(); }
    activeMode = 2;
    const fresh = refreshCcdRuntime();
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(topologyReads, 1, 'the new probe must dispatch before the old reply');
    await fresh;
    assert.equal(ccdState.mode, 2);
    held.release({ supported: false, available: false, reason: 'old topology' });
    await old;
    assert.equal(ccdState.mode, 2);
    assert.equal(ccdState.capability?.available, true);
  } else if (scenario === 'retire-startup-topology-probe') {
    const drain = () => new Promise<void>(resolve => setImmediate(resolve));
    const held = holdMockIpcReply('cpu.topology');
    const unwatch = watchRememberedCcdStartup(() => true);
    try {
      await drain();
      assert.ok(held.captured());
      assert.deepEqual(modes, []);
      publication++; ready();
      await drain();
      assert.deepEqual(modes, [2], 'new Ready restores without waiting for the old topology reply');
      assert.deepEqual(origins, ['startup-restore']);
      held.release({ supported: false, available: false, reason: 'old topology' });
      await drain();
      assert.deepEqual(modes, [2]);
      assert.equal(ccdState.mode, 2);
      assert.equal(ccdState.capability?.available, true);
    } finally { unwatch(); }
  } else if (scenario === 'delayed-manual-reply') {
    await refreshCcdRuntime();
    const held = holdMockIpcReply('cpu.setCcdMode');
    const first = selectCcdMode(1);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.ok(held.captured());
    activeMode = 0; leaseOffset = 2;
    content = JSON.stringify({ ...original, cpu: { ...original.cpu, ccdMode: 0 } });
    ++revision;
    const latest = content;
    held.release({ ok: true, accepted: true, requestId: 'earlier-selection', generation: 1,
      mode: 1, operation: 'process_affinity', mechanism: 'fixture', effectScope: 'fixture',
      physicalCcdPowerOff: false, targetMask: 'ff', applicationState: 'applied', applied: true,
      affected: { attempted: 1, verified: 1, openFailed: 0, setFailed: 0, verifyFailed: 0 } });
    assert.equal(await first, false);
    assert.deepEqual(submittedLeases, [{generation:1,mode:1}]);
    assert.equal(content, latest);
    assert.deepEqual(saved, []);
    assert.equal(ccdState.busy, false);
  } else if (scenario === 'late-manual' || scenario === 'same-mode-replaced' || scenario === 'late-save-only') {
    const saveOnly = scenario === 'late-save-only';
    if (saveOnly) { activeMode = 1; leaseOffset = 1; }
    await refreshCcdRuntime();
    replaceBeforeCommit = scenario === 'same-mode-replaced' ? 1 : 0;
    assert.equal(await selectCcdMode(1), false, 'old lease reported a successful save');
    assert.deepEqual(saved, [], 'old receipt overwrote a newer selection');
    assert.deepEqual(submittedLeases, [{generation:1,mode:1}]);
    assert.equal(JSON.parse(content).cpu.ccdMode, replaceBeforeCommit);
    assert.deepEqual(modes, saveOnly ? [] : [1]);
    assert.equal(ccdState.busy, false);
  } else if (scenario === 'manual-wins') {
    await refreshCcdRuntime();
    const startup = restoreRememberedCcdMode(() => true);
    assert.equal(await selectCcdMode(1), true);
    await startup;
    assert.deepEqual(modes, [1]);
    assert.deepEqual(origins, [undefined]);
    assert.deepEqual(saved, [1]);
  } else if (scenario === 'rejected-manual-before-startup' || scenario === 'lost-manual-ack-before-startup') {
    const lostAck = scenario === 'lost-manual-ack-before-startup';
    await refreshCcdRuntime();
    refusal = lostAck ? 'lost-ack' : 'rejected';
    assert.equal(await selectCcdMode(1), false);
    assert.deepEqual(modes, [1]);
    assert.deepEqual(saved, []);
    refusal = undefined;
    publication++; ready();
    await restoreRememberedCcdMode(() => true);
    assert.deepEqual(modes, lostAck ? [1] : [1, 2]);
    assert.equal(ccdState.mode, lostAck ? 1 : 2);
    assert.deepEqual(saved, []);
  } else if (scenario === 'startup-overlaps-rejected-manual' || scenario === 'startup-overlaps-lost-manual-ack') {
    await refreshCcdRuntime();
    const held = holdMockIpcReply('cpu.setCcdMode');
    const manual = selectCcdMode(1);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.ok(held.captured());
    const startup = restoreRememberedCcdMode(() => true);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.deepEqual(modes, [], 'startup must not write while the manual reply is held');
    const lostAck = scenario === 'startup-overlaps-lost-manual-ack';
    if (lostAck) activeMode = 1;
    held.release(lostAck ? { ok: true } : { ok: false, error: 'fixture rejection' });
    assert.equal(await manual, false);
    await startup;
    assert.deepEqual(modes, lostAck ? [] : [2], 'restore without another Ready publication, unless a live lease already exists');
    assert.equal(ccdState.mode, lostAck ? 1 : 2);
    assert.deepEqual(saved, []);
  } else if (scenario === 'pending-save-retry' || scenario === 'pending-save-retry-replaced' ||
             scenario === 'applied-save-retry' || scenario === 'applied-save-retry-replaced') {
    await refreshCcdRuntime();
    const pending = scenario.startsWith('pending');
    refusal = pending ? 'pending' : undefined;
    refuseSave = true;
    assert.equal(await selectCcdMode(2), false);
    assert.equal(ccdState.saveUnconfirmed, true);
    assert.deepEqual(modes, [2]);
    const replaced = scenario.endsWith('-replaced');
    if (replaced) leaseOffset++;
    refuseSave = false;
    topologyAvailable = false;
    assert.equal(await selectCcdMode(2), false);
    assert.deepEqual(modes, [2], 'unavailable lease evidence must not replay the native write');
    assert.deepEqual(saved, []);
    assert.equal(ccdState.saveUnconfirmed, true);
    topologyAvailable = true;
    assert.equal(await selectCcdMode(2), replaced && !pending);
    assert.deepEqual(modes, replaced ? [2, 2] : [2]);
    assert.deepEqual(saved, [2]);
    assert.equal(ccdState.receipt?.applicationState, pending ? 'pending' : 'applied');
    assert.equal(ccdState.saveUnconfirmed, false);
  } else if (scenario === 'refresh-before-save-retry') {
    await refreshCcdRuntime();
    refuseSave = true;
    assert.equal(await selectCcdMode(2), false);
    leaseOffset++;
    await refreshCcdRuntime();
    assert.equal(ccdState.receipt, null);
    assert.equal(ccdState.saveUnconfirmed, true);
    refuseSave = false;
    assert.equal(await selectCcdMode(2), true);
    assert.deepEqual(modes, [2, 2]);
    assert.deepEqual(saved, [2]);
    assert.equal(ccdState.saveUnconfirmed, false);
  } else if (scenario === 'same-mode-replacement') {
    await refreshCcdRuntime();
    refusal = 'pending';
    await selectCcdMode(2);
    await refreshCcdRuntime();
    assert.equal(ccdState.receipt?.applicationState, 'pending');
    assert.equal(retryCurrentCcd.value, true);
    leaseOffset++;
    await refreshCcdRuntime();
    assert.equal(ccdState.mode, 2);
    assert.equal(ccdState.receipt, null, 'same mode with a different lease must retire old proof');
    assert.equal(ccdState.notice, '');
    assert.equal(retryCurrentCcd.value, false);
    assert.deepEqual(modes, [2]);
    assert.deepEqual(saved, [2]);
  } else if (scenario === 'pending') {
    await refreshCcdRuntime();
    refusal = 'pending';
    assert.equal(await selectCcdMode(2), false);
    assert.deepEqual(modes, [2]);
    assert.deepEqual(saved, [2]);
    assert.equal(ccdState.receipt?.applicationState, 'pending');
    assert.equal(ccdState.savedMode, 2);
  } else if (scenario === 'late-save-publication') {
    await refreshCcdRuntime();
    const held = holdMockIpcReply('settings.write');
    const selection = selectCcdMode(1);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.ok(held.captured());
    assert.deepEqual(modes, [1]);
    content = JSON.stringify({ ...original, cpu: { ...original.cpu, ccdMode: 1 } });
    revision++;
    publication++; ready();
    held.release({ ok: true, content, stamp: String(revision) });
    assert.equal(await selection, false);
    assert.equal(ccdState.savedMode, undefined, 'a retired save receipt must not publish the saved preference');
    assert.equal(ccdState.notice, '');
    assert.equal(ccdState.saveUnconfirmed, true);
    assert.equal(ccdState.busy, false);
    await selectCcdMode(1);
    assert.deepEqual(modes, [1], 'the existing lease is reused on explicit retry');
    assert.equal(ccdState.savedMode, 1);
    assert.equal(ccdState.saveUnconfirmed, false);
  } else if (scenario === 'remember-lease-page-closed' || scenario === 'remember-lease-power-retired') {
    activeMode = 1;
    await restoreRememberedCcdMode(() => true);
    assert.equal(ccdState.savedMode, 2);
    const held = holdMockIpcReply('cpu.topology');
    let open = true;
    const selection = selectCcdMode(1, () => open);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.ok(held.captured());
    assert.equal(settingsWriteAttempts, 0);
    if (scenario === 'remember-lease-page-closed') open = false;
    else { allowWrites = false; publication++; ready(); }
    held.release({ ...ccdState.capability, multiCcdConfirmed: true, coreArchitectureDetected: true, heterogeneous: false });
    assert.equal(await selection, false);
    assert.equal(ccdState.busy, false);
    assert.equal(ccdState.savedMode, 2);
    assert.deepEqual(modes, []);
    assert.equal(settingsWriteAttempts, 0);
    assert.equal(JSON.parse(content).cpu.ccdMode, 2);
  } else if (scenario === 'remember-replaced-live-lease' || scenario === 'remember-unavailable-live-lease') {
    activeMode = 1;
    await restoreRememberedCcdMode(() => true);
    assert.equal(ccdState.savedMode, 2);
    assert.equal(ccdState.mode, 1);
    assert.equal(retryCurrentCcd.value, true);
    activeMode = 2;
    leaseOffset++;
    topologyAvailable = scenario === 'remember-replaced-live-lease';
    assert.equal(await selectCcdMode(1), topologyAvailable);
    assert.deepEqual(modes, topologyAvailable ? [1] : []);
    assert.deepEqual(saved, topologyAvailable ? [1] : []);
    assert.equal(JSON.parse(content).cpu.ccdMode, activeMode);
    assert.equal(ccdState.savedMode, activeMode);
    assert.equal(ccdState.busy, false);
  } else if (scenario === 'remember-unsaved-live-lease') {
    await restoreRememberedCcdMode(() => true);
    assert.equal(retryCurrentCcd.value, false, 'the implicit all-cores default needs no repair');
    activeMode = 1;
    await refreshCcdRuntime();
    assert.equal(ccdState.mode, 1);
    assert.equal(ccdState.savedMode, null);
    assert.equal(retryCurrentCcd.value, true);
    await selectCcdMode(1);
    assert.deepEqual(modes, [], 'saving an existing lease must not replay its native write');
    assert.deepEqual(saved, [1]);
    assert.equal((await repo.loadSettings({ requireReady: true })).cpu.ccdMode, 1);
    assert.equal(retryCurrentCcd.value, false);
    await selectCcdMode(1);
    assert.deepEqual(saved, [1], 'reselecting an already saved lease must be a no-op');
  } else if (scenario === 'live-lease') {
    activeMode = 1;
    await restoreRememberedCcdMode(() => true);
    assert.equal(ccdState.mode, 1);
    assert.deepEqual(modes, []);
    assert.deepEqual(saved, []);
  } else if (scenario === 'failed-startup-ready-watch') {
    const drain = () => new Promise<void>(resolve => setImmediate(resolve));
    refusal = 'failed';
    const unwatch = watchRememberedCcdStartup(() => true);
    try {
      await drain();
      assert.deepEqual(modes, [2]);
      activeMode = null;
      refusal = undefined;
      publication++; ready();
      await drain();
      assert.deepEqual(modes, [2, 2]);
      assert.equal(ccdState.receipt?.applicationState, 'applied');
      activeMode = null;
      publication++; ready();
      await drain();
      assert.deepEqual(origins, ['startup-restore', 'startup-restore']);
      assert.deepEqual(saved, []);
    } finally { unwatch(); }
  } else if (['failed-startup','unknown-startup','failed-startup-live','pending-startup'].includes(scenario)) {
    refusal = scenario.startsWith('failed') ? 'failed' : scenario.startsWith('unknown') ? 'unknown' : 'pending';
    await restoreRememberedCcdMode(() => true);
    assert.deepEqual(modes, [2]);
    const live = scenario.endsWith('-live'), pending = refusal === 'pending';
    const label = (mode:number) => ccdOptions.value.find(option=>option.value===mode)?.label;
    assert.match(label(2)!,pending ? /待确认/ : refusal === 'failed' ? /失败/ : /未知/);
    assert.equal(label(1),'CCD · 1');
    assert.equal(retryCurrentCcd.value,true);
    activeMode = live ? 1 : null;
    refusal = undefined;
    publication++; ready();
    await Promise.all([restoreRememberedCcdMode(() => true),restoreRememberedCcdMode(() => true)]);
    assert.deepEqual(modes, live || pending ? [2] : [2,2]);
    assert.equal(ccdState.mode, live ? 1 : 2);
    if (live) {
      assert.equal(ccdState.receipt, null);
      assert.equal(ccdState.savedMode, 2);
      assert.equal(label(1), 'CCD · 1');
      assert.equal(label(2), 'CCD · 2（已保存）');
      assert.equal(retryCurrentCcd.value, true);
    } else if (pending) assert.match(label(2)!,/待确认/);
    else assert.equal(label(2),'CCD · 2');
    assert.deepEqual(saved, []);
  } else if (scenario === 'rejected-startup' || scenario === 'lost-ack-startup') {
    const lostAck = scenario === 'lost-ack-startup';
    refusal = lostAck ? 'lost-ack' : 'rejected';
    await restoreRememberedCcdMode(() => true);
    assert.deepEqual(modes, [2]);
    refusal = undefined;
    publication++; ready();
    await Promise.all([restoreRememberedCcdMode(() => true), restoreRememberedCcdMode(() => true)]);
    assert.equal(ccdState.mode, 2);
    assert.deepEqual(modes, lostAck ? [2] : [2, 2]);
    assert.deepEqual(saved, []);
  } else if (scenario === 'topology-recovered' || scenario === 'topology-recovered-live' || scenario === 'topology-recovered-stop') {
    const drain = () => new Promise<void>(resolve => setImmediate(resolve));
    startupTopologyFailure = 'cache_read_failed';
    const unwatch = watchRememberedCcdStartup(() => true);
    try {
      await drain();
      assert.equal(ccdState.savedMode, 2);
      assert.deepEqual(modes, []);
      if (scenario === 'topology-recovered-stop') unwatch();
      if (scenario === 'topology-recovered-live') activeMode = 1;
      startupTopologyFailure = undefined;
      await refreshCcdRuntime();
      await drain();
      const expected = scenario === 'topology-recovered' ? [2] : [];
      assert.deepEqual(modes, expected);
      assert.deepEqual(origins, expected.map(() => 'startup-restore'));
      await refreshCcdRuntime();
      await drain();
      assert.deepEqual(modes, expected);
      assert.deepEqual(saved, []);
    } finally { unwatch(); }
  } else if (scenario === 'architecture-unconfirmed' || scenario === 'cpuid-unconfirmed') {
    // The performance page needs more evidence than the native affinity control.
    startupTopologyFailure = scenario === 'architecture-unconfirmed' ? 'core_architecture_unknown' : 'cpuid_sampling_unavailable';
    await restoreRememberedCcdMode(() => true);
    assert.equal(ccdState.capability?.performanceSupported, false);
    assert.equal(ccdState.capability?.available, true);
    assert.deepEqual(modes, [2]);
    startupTopologyFailure = undefined;
    publication++; ready();
    await restoreRememberedCcdMode(() => true);
    assert.deepEqual(modes, [2]);
    assert.deepEqual(origins, ['startup-restore']);
    assert.equal(JSON.parse(content).cpu.ccdMode, 2);
    assert.deepEqual(saved, []);
  } else if (scenario === 'cache-size-query-retry' || scenario === 'cache-read-retry' || scenario === 'single-domain-no-retry') {
    const singleDomain = scenario === 'single-domain-no-retry';
    startupTopologyFailure = singleDomain ? 'single_active_ccd' : scenario === 'cache-read-retry' ? 'cache_read_failed' : 'cache_size_query_failed';
    await restoreRememberedCcdMode(() => true);
    assert.deepEqual(modes, []);
    assert.equal(ccdState.savedMode, 2);
    assert.equal(topologyReads, 1);
    if (!singleDomain) startupTopologyFailure = undefined;
    publication++; ready();
    await restoreRememberedCcdMode(() => true);
    assert.deepEqual(modes, singleDomain ? [] : [2]);
    assert.deepEqual(origins, singleDomain ? [] : ['startup-restore']);
    assert.equal(topologyReads, singleDomain ? 1 : 2);
    assert.equal(JSON.parse(content).cpu.ccdMode, 2);
    assert.deepEqual(saved, []);
  } else if (scenario === 'settings-page-directory' || scenario === 'settings-page-persistent') {
    const drain = () => new Promise<void>(resolve => setImmediate(resolve));
    settingsReadFault = 'metadata-read-failed';
    const unwatch = watchRememberedCcdStartup(() => true);
    try {
      await drain();
      assert.equal(mainSettingsReads, 1);
      const replaced = scenario === 'settings-page-directory';
      if (replaced) {
        repo.setSettingsDirectory('Q:/YMCC-CCD-REPLACEMENT');
        settingsReadFault = undefined;
      }
      await refreshCcdRuntime();
      await drain();
      await drain();
      assert.equal(mainSettingsReads, replaced ? 1 : 2);
      assert.equal(topologyReads, 1);
      assert.deepEqual(modes, []);
      assert.equal(settingsWriteAttempts, 0);
    } finally { unwatch(); }
  } else if (scenario === 'settings-page-retry' || scenario === 'settings-page-live' || scenario === 'settings-page-stop') {
    const drain = () => new Promise<void>(resolve => setImmediate(resolve));
    settingsReadFault = 'content-read-failed';
    const unwatch = watchRememberedCcdStartup(() => true);
    try {
      await drain();
      assert.equal(mainSettingsReads, 1);
      assert.equal(topologyReads, 0);
      assert.equal(ccdState.savedMode, undefined);
      if (scenario === 'settings-page-stop') unwatch();
      if (scenario === 'settings-page-live') activeMode = 1;
      settingsReadFault = undefined;
      await refreshCcdRuntime();
      await drain();
      const expected = scenario === 'settings-page-retry' ? [2] : [];
      assert.deepEqual(modes, expected);
      assert.deepEqual(origins, expected.map(() => 'startup-restore'));
      assert.equal(ccdState.savedMode, scenario === 'settings-page-stop' ? undefined : 2);
      await refreshCcdRuntime();
      await drain();
      assert.equal(mainSettingsReads, scenario === 'settings-page-stop' ? 1 : 2);
      assert.deepEqual(modes, expected);
      assert.equal(settingsWriteAttempts, 0);
    } finally { unwatch(); }
  } else if (scenario === 'settings-metadata-read-retry' || scenario === 'settings-content-read-retry') {
    const drain = () => new Promise<void>(resolve => setImmediate(resolve));
    const before = content;
    assert.equal(JSON.parse(before).cpu.ccdMode, 2);
    settingsReadFault = scenario === 'settings-metadata-read-retry' ? 'metadata-read-failed' : 'content-read-failed';
    const unwatch = watchRememberedCcdStartup(() => true);
    await drain();
    assert.equal(mainSettingsReads, 1);
    assert.equal(topologyReads, 0);
    assert.deepEqual(modes, []);
    assert.equal(settingsWriteAttempts, 0);
    assert.equal(content, before);

    settingsReadFault = undefined;
    publication++; ready();
    await drain();
    assert.equal(mainSettingsReads, 2);
    assert.equal(topologyReads, 1);
    assert.deepEqual(modes, [2]);
    assert.deepEqual(origins, ['startup-restore']);
    assert.equal(ccdState.savedMode, 2);
    assert.equal(ccdState.mode, 2);

    publication++; ready();
    await drain();
    assert.equal(mainSettingsReads, 2);
    assert.deepEqual(modes, [2]);
    assert.equal(settingsWriteAttempts, 0);
    assert.equal(content, before);
    unwatch();
  } else if (scenario === 'ready-publication-watch') {
    const drain = () => new Promise<void>(resolve => setImmediate(resolve));
    refusal = 'rejected';
    const unwatch = watchRememberedCcdStartup(() => true);
    await drain();
    assert.deepEqual(modes, [2]);
    assert.equal(ccdState.mode, 0);
    assert.equal(ccdOptions.value.find(option => option.value === 2)?.label, 'CCD · 2（已保存）');
    assert.equal(ccdOptions.value.find(option => option.value === 0)?.label, 'CCD · 全部');
    publication++; ready();
    await drain();
    assert.deepEqual(modes, [2, 2], 'revision-only Ready must retry through the subscription');
    refusal = undefined;
    publication++; ready();
    await drain();
    assert.deepEqual(modes, [2, 2, 2]);
    assert.equal(ccdState.mode, 2);
    assert.equal(ccdOptions.value.find(option => option.value === 2)?.label, 'CCD · 2');
    unwatch();
    publication++; ready();
    await drain();
    assert.deepEqual(modes, [2, 2, 2]);
    assert.deepEqual(saved, []);
  } else if (scenario === 'revoked') {
    const stale = restoreRememberedCcdMode(() => true);
    publication++; allowWrites = false; ready();
    await stale;
    assert.deepEqual(modes, []);
    publication++; allowWrites = true; ready();
    await restoreRememberedCcdMode(() => true);
    assert.deepEqual(modes, [2]);
  } else {
    await Promise.all([restoreRememberedCcdMode(() => true), restoreRememberedCcdMode(() => true)]);
    assert.deepEqual(modes, existing === 2 ? [2] : []);
    assert.deepEqual(origins, existing === 2 ? ['startup-restore'] : []);
    assert.equal(ccdState.mode, existing === 2 ? 2 : 0);
    assert.deepEqual(saved, []);
    if (Number.isNaN(existing)) {
      await refreshCcdRuntime();
      refusal = 'rejected'; assert.equal(await selectCcdMode(2), false);
      refusal = 'failed'; assert.equal(await selectCcdMode(2), false);
      assert.deepEqual(saved, []);
      refusal = undefined; refuseSave = true; assert.equal(await selectCcdMode(2), false);
      assert.equal(ccdState.saveUnconfirmed, true);
      assert.deepEqual(saved, []);
      refuseSave = false; assert.equal(await selectCcdMode(2), false); // Save-only retry, no second native write.
      assert.deepEqual(modes, [2, 2, 2]);
      assert.deepEqual(saved, [2]);
      assert.equal((await repo.loadSettings({ requireReady: true })).cpu.ccdMode, 2);
      const after = JSON.parse(content);
      assert.deepEqual(after.cpu.autostart, original.cpu.autostart);
      assert.deepEqual(after.cpu.lock, original.cpu.lock);
      assert.equal(await selectCcdMode(0), true);
      assert.deepEqual(saved, [2, 0]);
      assert.equal(JSON.parse(content).cpu.ccdMode, 0);
    }
  }
  stop();
  console.log(`PASS CCD memory ${scenario ?? (Number.isNaN(existing) ? 'save/retry/reset' : `startup ${existing}`)}`);
}

void main().catch(error => { console.error(error); process.exitCode = 1; });
