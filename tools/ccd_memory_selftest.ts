// Actual CCD bridge and settings repository, with memory-only IPC.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import 'vue'; // Initialize Vue before the mock shell installs its minimal document.
import './mock-shell';
import * as sharedPower from '../src/bridge/powerLifecycleState';
import { captureSharedPowerPublicationPermit, onSharedPowerLifecycle } from '../src/bridge/powerLifecycleState';
import { emitMockIpcEvent, holdMockIpcReply } from './mock-shell';
import * as repo from '../src/bridge/settingsRepository';
import { setCcdMode } from '../src/bridge/cpuctl';
import { managedCcdVerified, ccdOptions, ccdState, refreshCcdRuntime, restoreRememberedCcdMode, retryCurrentCcd, selectCcdMode, watchCcdSettingsTopology, watchRememberedCcdStartup } from '../src/bridge/ccdRuntime';

async function main() {
  const original = repo.normalizeSettings({ cpu: { autostart: { ccd: { enabled: true, mode: 1 } }, lock: { ac: 80 } } });
  let content = JSON.stringify(original), revision = 1, activeMode: number | null = null;
  let refuseSave = false, refusal: string | undefined, allowWrites = true, publication = 1, leaseOffset = 0, topologyAvailable = true;
  let startupTopologyFailure: string | undefined;
  let topologyReads = 0;
  let replayTopology: Record<string, unknown> | undefined;
  let replayReceipt: Record<string, unknown> | undefined;
  const maskRequests: unknown[] = [];
  let beforeStartupSet: (() => unknown) | undefined;
  let topologyFault: unknown, receiptFault: unknown;
  let evidenceFault: Record<string, unknown> = {};
  let settingsReadFault: 'metadata-read-failed' | 'content-read-failed' | undefined;
  let mainSettingsReads = 0;
  let settingsWriteAttempts = 0;
  let replaceBeforeCommit: number | undefined;
  let mergeBeforeCommit: ((latest: any) => void) | undefined;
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
        if (mergeBeforeCommit) {
          // A same-value submission has no CPU leaf delta. Native keeps the
          // newer on-disk field while returning the merged document.
          assert.equal(args.baseline.cpu.ccdMode, JSON.parse(args.content).cpu.ccdMode);
          const latest = JSON.parse(args.content);
          mergeBeforeCommit(latest);
          content = JSON.stringify(latest);
        } else content = args.content;
        saved.push(JSON.parse(content).cpu.ccdMode);
        return { ok: true, content, stamp: String(++revision) };
      }
      if (cmd === 'cpu.topology') {
        topologyReads++;
        if (replayTopology) return structuredClone(replayTopology);
      }
      if (cmd === 'cpu.topology' && topologyFault !== undefined && process.argv[3] === 'probe-null') return null;
      if (cmd === 'cpu.topology' && topologyFault !== undefined && scenario?.startsWith('probe-topology-')) {
        return { supported: false, available: false, reason: 'invalid_topology', performanceReason: 'invalid_topology',
          l3Domains: 2, logical: 16, ccdMasks: ['ff', 'ff0'] };
      }
      const missingProof = startupTopologyFailure === 'core_architecture_unknown' || startupTopologyFailure === 'cpuid_sampling_unavailable';
      if (cmd === 'cpu.topology' && startupTopologyFailure && !missingProof) return {
        supported: false, available: false, reason: 'fewer_than_two_domains',
        performanceReason: startupTopologyFailure, l3Domains: startupTopologyFailure === 'single_active_ccd' ? 1 : 0,
      };
      const highBits = scenario === 'receipt-mask-high';
      const masks = highBits ? ['ff00', '0xFE00000000000001'] : ['ff', 'ff00'];
      if (cmd === 'cpu.topology') return {
        supported: true, available: topologyAvailable, performanceSupported: !missingProof,
        performanceReason: startupTopologyFailure, multiCcdConfirmed: !missingProof,
        coreArchitectureDetected: startupTopologyFailure !== 'core_architecture_unknown', heterogeneous: false, operation: 'process_affinity',
        mechanism: 'fixture', effectScope: 'fixture', physicalCcdPowerOff: false, topologySource: 'fixture',
        l3Domains: 2, logical: 16, physical: 8, ccdMasks: masks,
        domains: [
          { index: 1, mask: masks[0], logical: 8 },
          ...(topologyFault && scenario === 'probe-domains-extra' ? [null] : []),
          ...(topologyFault && scenario === 'probe-domains-short' ? [] :
            [{ index: 2, mask: masks[1], logical: topologyFault && scenario === 'probe-domains-mismatch' ? 7 : 8 }]),
        ],
        lease: topologyFault !== undefined ? topologyFault : { owner: 'fixture', active: activeMode !== null, mode: activeMode ?? 0, generation: currentGeneration() },
      };
      if (cmd === 'cpu.setCcdMode') {
        assert.deepEqual(args.powerScope, [1, 0, 0]);
        assert.equal(args.powerPublicationRevision, publication);
        modes.push(args.mode);
        origins.push(args.origin);
        maskRequests.push(args.expectedTargetMask);
        if (replayReceipt) {
          // Duplicate UI selections may skip historical generations. Preserve
          // the real generation of the next supplied acknowledgement for CAS.
          activeMode = args.mode;
          leaseOffset = Number(replayReceipt.generation) - modes.length;
          return structuredClone(replayReceipt);
        }
        if (scenario?.startsWith('receipt-mask-guard-') && modes.length === 1)
          return { ok: false, accepted: false, reason: 'ccd_topology_changed' };
        if (args.origin === 'startup-restore' && beforeStartupSet) return beforeStartupSet();
        if (refusal === 'rejected') return { ok: false, error: 'fixture rejection' };
        activeMode = args.mode;
        if (refusal === 'lost-ack') return { ok: true };
        return {
          ...(receiptFault === undefined ? {} : { lease: receiptFault }),
          ok: true, accepted: true, requestId: `fixture-${modes.length}`, generation: modes.length + leaseOffset,
          mode: args.mode, operation: 'process_affinity', mechanism: 'fixture', effectScope: 'fixture',
          physicalCcdPowerOff: false, targetMask: ['0xFFFF','0xFF','0xFF00'][args.mode], applicationState: refusal ?? 'applied', applied: !refusal,
          affected: { attempted: 1, verified: refusal ? 0 : 1, openFailed: 0, setFailed: 0, verifyFailed: 0 },
          ...evidenceFault,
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
  if (scenario?.startsWith('app-gate-')) {
    const fault = scenario.slice('app-gate-'.length);
    assert.ok(['ready','lost','persistent','denied','retry-denied','retired','nonboot'].includes(fault));
    assert.equal(existing, 2);
    const app = readFileSync('src/App.vue', 'utf8');
    const section = (start: string, end: string) => {
      const a = app.indexOf(start), b = app.indexOf(end, a + start.length);
      assert.ok(a >= 0 && b > a && app.lastIndexOf(start) === a, start);
      return app.slice(a, b);
    };
    const helpers = section('function matchesOrdinaryPowerScope(', 'function waitForBootModePower(') +
      section('async function runOrdinaryPowerRestore(', '// AC/DC broadcasts');
    const startup = section('ccdStartupArmed = !aiCpuIsolated;', "deckyMirrorHost?.startupPhase('tray')");
    const { transformSync } = createRequire(__filename)('esbuild');
    const code = transformSync(helpers + '\nasync function start(){' + startup + '}', {loader:'ts'}).code;
    let reads = 0, restores = 0;
    const ports = {
      ...sharedPower, watchRememberedCcdStartup, restoreRememberedCcdMode, aiCpuIsolated:false, resumeLifecycleActive:true,
      stopStartupPerformanceWatch:null,
      powerLifecycle: { get: async () => {
        ++reads;
        if (fault === 'retired') { allowWrites = false; publication++; ready(); }
        // Keep the shared owner's independent follow-up read denied as well.
        if (fault === 'denied' || (fault === 'retry-denied' && reads === 2)) { allowWrites = false; return power(); }
        if (fault === 'persistent' || (reads === 1 && fault !== 'ready')) throw Error('lost read');
        return power();
      }},
      reconcileRememberedPowerScheme:async () => 'yeman',
      restorePerformanceScheduleIfConfigured:async () => { ++restores; return 'manual'; },
    };
    const run = new Function(...Object.keys(ports), 'let ccdStartupArmed=false;\n' + code +
      '\nconst stop=watchRememberedCcdStartup(()=>ccdStartupArmed);return {stop,start,runOrdinaryPowerRestore};');
    const boot = run(...Object.values(ports));
    try {
      if (fault === 'nonboot') await boot.runOrdinaryPowerRestore(async () => { ++restores; });
      else await boot.start();
      await new Promise<void>(resolve => setImmediate(resolve));
    } finally { boot.stop(); }
    const accepted = fault === 'ready' || fault === 'lost';
    assert.deepEqual(modes, accepted ? [2] : []);
    assert.deepEqual(origins, accepted ? ['startup-restore'] : []);
    assert.equal(restores, Number(accepted));
    assert.equal(mainSettingsReads, Number(accepted));
    assert.equal(reads, ['lost','persistent','retry-denied'].includes(fault) ? 2 : 1);
    assert.equal(settingsWriteAttempts, 0);
  } else if (scenario === 'restart-save') {
    assert.ok([0,1,2].includes(existing));
    const previous = existing === 2 ? 1 : 2;
    content = JSON.stringify({ ...original, cpu: { ...original.cpu, ccdMode: previous } });
    activeMode = previous;
    leaseOffset = 1;
    await refreshCcdRuntime();
    assert.equal(ccdState.mode, previous);
    assert.equal(await selectCcdMode(existing), true);
    assert.deepEqual(saved, [existing]);
    assert.deepEqual(modes, [existing]);
    assert.equal(JSON.parse(content).cpu.ccdMode, existing);
    console.log('CCD_DOCUMENT ' + Buffer.from(content).toString('base64'));
  } else if (scenario === 'restart-read') {
    assert.ok(Number.isNaN(existing), 'reader must not receive a seeded mode');
    content = readFileSync(0, 'utf8');
    const initial = content;
    const mode = JSON.parse(content).cpu.ccdMode;
    assert.ok([0,1,2].includes(mode));
    const unwatch = watchRememberedCcdStartup(() => true);
    try {
      await new Promise<void>(resolve => setImmediate(resolve));
      assert.equal(ccdState.savedMode, mode);
      assert.equal(ccdState.mode, mode);
      publication++; ready();
      await new Promise<void>(resolve => setImmediate(resolve));
      assert.deepEqual(modes, mode ? [mode] : []);
      assert.deepEqual(origins, mode ? ['startup-restore'] : []);
      assert.equal(settingsWriteAttempts, 0);
      assert.equal(content, initial);
      assert.deepEqual(JSON.parse(content).cpu.lock, original.cpu.lock);
      assert.deepEqual(JSON.parse(content).cpu.autostart, original.cpu.autostart);
      console.log(JSON.stringify({mode, modes, origins, topologyReads, mainSettingsReads, settingsWriteAttempts}));
    } finally { unwatch(); }
  } else if (scenario?.startsWith('probe-')) {
    const drain = () => new Promise<void>(resolve => setImmediate(resolve));
    const good = { owner: 'fixture', active: true, mode: 1, generation: 1 };
    const inactive = { owner: 'fixture', active: false, mode: 0, generation: 0 };
    const faults: Record<string, unknown> = {
      'probe-domains-extra': inactive,
      'probe-domains-short': inactive,
      'probe-domains-mismatch': inactive,
      'probe-no-lease': null,
      'probe-recovered-active': null,
      'probe-recovered-all': null,
      'probe-still-invalid': null,
      'probe-inactive-generation': { ...good, active: false, mode: 0 },
      'probe-inactive-mode': { ...good, active: false },
      'probe-invalid-generation': { ...good, generation: 0 },
      'probe-unknown-domain': { ...good, mode: 3 },
      'probe-null': null,
      'probe-topology-recovered': null,
      'probe-topology-live': null,
      'probe-topology-persistent': null,
      'probe-topology-ready': null,
      'probe-topology-changed': null,
      'probe-topology-cleared': null,
    };
    assert.ok(Object.hasOwn(faults,scenario));
    topologyFault = faults[scenario];
    const unwatch = watchRememberedCcdStartup(() => true);
    try {
      await drain();
      assert.equal(ccdState.savedMode, 2);
      assert.deepEqual(modes, [], 'an inconsistent topology must not authorize a write');
      assert.equal(ccdState.capability?.available, false);
      if (scenario.startsWith('probe-topology-')) assert.equal(ccdState.capability?.reason, 'invalid_topology');
      if (scenario !== 'probe-still-invalid' && scenario !== 'probe-topology-persistent') topologyFault = undefined;
      if (scenario === 'probe-recovered-active' || scenario === 'probe-topology-live') activeMode = 1;
      if (scenario === 'probe-recovered-all') activeMode = 0;
      const preference = scenario === 'probe-topology-changed' ? 1 : scenario === 'probe-topology-cleared' ? 0 : 2;
      if (preference !== 2) {
        content = JSON.stringify({ ...original, cpu: { ...original.cpu, ccdMode: preference } });
        revision++;
      }
      const expected = activeMode === null && topologyFault === undefined && preference ? [preference] : [];
      if (scenario === 'probe-topology-ready') { publication++; ready(); }
      else await refreshCcdRuntime();
      await drain();
      assert.deepEqual(modes, expected, 'restore only after recovery and without replacing a live selection');
      assert.deepEqual(origins, expected.map(() => 'startup-restore'));
      await refreshCcdRuntime();
      await drain();
      assert.deepEqual(modes, expected);
      assert.equal(JSON.parse(content).cpu.ccdMode,preference);
      assert.equal(ccdState.savedMode, preference);
      if (scenario === 'probe-topology-persistent') assert.equal(topologyReads, 3);
      assert.deepEqual(saved, []);
    } finally { unwatch(); }
  } else if (scenario === 'receipt-invalid-evidence') {
    await refreshCcdRuntime();
    const counts = { attempted: 2, verified: 2, openFailed: 0, setFailed: 0, verifyFailed: 0 };
    const partial = { ...counts, verified: 1, openFailed: 1, captureFailed: 0, staleAborted: 0, ownerChanged: 0 };
    const invalid = [
      ...[{ openFailed: 2 }, { staleAborted: 1 }, { ownerChanged: -1 }, { captureFailed: '0' },
        { verified: 0, openFailed: 2 }, { openFailed: 0 }, { verified: 2, openFailed: 0 }]
        .map(change => ({ affected: { ...partial, ...change }, applicationState: 'pending', applied: false,
          reason: 'partial_verified_process_targets' })),
      { affected: { ...counts, attempted: 0, verified: 0 } },
      { ok: 'false' }, { ok: 1 }, { ok: null }, { ok: undefined },
      ...['not_verified', '', false, null].flatMap(verification => [
        { verification, affected: counts },
        { verification, affected: partial, applicationState: 'pending', applied: false, reason: 'partial_verified_process_targets' },
      ]),
      ...['openFailed','setFailed','verifyFailed','captureFailed','staleAborted','ownerChanged']
        .map(key => ({ affected: { ...counts, [key]: 1 } })),
      { affected: { ...counts, verified: 1 } },
      { affected: { ...counts, verified: 3 } },
      { affected: { ...counts, verified: 3 }, applicationState: 'pending', applied: false },
      ...['no_current_process_targets', 'process_inventory_unavailable', 'partial_verified_process_targets',
        'no_verified_process_target', 'generation_changed_during_sweep'].map(reason => ({ reason, affected: counts })),
      ...['no_current_process_targets', 'no_verified_process_target', 'generation_changed_during_sweep']
        .map(reason => ({ reason, affected: partial, applicationState: 'pending', applied: false })),
      { reason: 'no_current_process_targets', affected: counts, applicationState: 'pending', applied: false },
    ];
    for (const bad of invalid) {
      evidenceFault = bad;
      const applied = await selectCcdMode(1);
      assert.equal(settingsWriteAttempts, 0, JSON.stringify(bad));
      assert.equal(applied, false, JSON.stringify(bad));
      assert.equal(JSON.parse(content).cpu.ccdMode, 2);
      assert.equal(ccdState.receipt, null);
    }
    evidenceFault = {};
    assert.equal(await selectCcdMode(1), true);
    assert.deepEqual(saved, [1]);
    evidenceFault = { affected: { ...counts, attempted: 0, verified: 0 }, applicationState: 'pending', applied: false };
    assert.equal(await selectCcdMode(2), false);
    assert.equal(ccdState.receipt?.applicationState, 'pending');
    assert.deepEqual(saved, [1, 2]);
    evidenceFault = { affected: { ...partial, openFailed: 0, ownerChanged: 1 },
      applicationState: 'pending', applied: false, reason: 'partial_verified_process_targets' };
    assert.equal(await selectCcdMode(1), false);
    assert.equal(ccdState.receipt?.affected.ownerChanged, 1);
    assert.equal(retryCurrentCcd.value, true);
    assert.deepEqual(saved, [1, 2, 1]);
    evidenceFault = { reason: 'no_current_process_targets', applicationState: 'pending', applied: false,
      affected: { ...counts, attempted: 0, verified: 0 } };
    assert.equal(await selectCcdMode(2), false);
    assert.equal(ccdState.receipt?.applicationState, 'pending');
    assert.deepEqual(saved, [1, 2, 1, 2]);
  } else if (['startup-peer-mode','startup-peer-all','startup-peer-lease','startup-peer-read-failed','startup-peer-retired'].includes(scenario)) {
    const newer = scenario === 'startup-peer-all' ? 0 : scenario === 'startup-peer-lease' ? 2 : 1;
    const currentAtStart = publication;
    const current = () => publication === currentAtStart;
    beforeStartupSet = () => {
      content = JSON.stringify({ ...original, cpu: { ...original.cpu, ccdMode: newer } });
      revision++;
      activeMode = newer === 0 ? null : 1;
      if (scenario === 'startup-peer-read-failed') settingsReadFault = 'content-read-failed';
      if (scenario === 'startup-peer-retired') { publication++; ready(); }
      return { ok: false, accepted: false, reason: newer === 2 ? 'ccd_lease_already_active' : 'ccd_saved_mode_changed' };
    };
    await restoreRememberedCcdMode(current);
    assert.deepEqual(modes,[2]);
    assert.equal(settingsWriteAttempts,0);
    assert.equal(JSON.parse(content).cpu.ccdMode,newer);
    assert.equal(ccdState.receipt,null);
    if (scenario === 'startup-peer-retired') {
      assert.equal(mainSettingsReads,1);
      assert.equal(topologyReads,1);
    } else {
      assert.equal(ccdState.savedMode, settingsReadFault ? undefined : newer);
      assert.equal(ccdState.mode, activeMode ?? 0);
      assert.equal(mainSettingsReads,2);
      assert.equal(topologyReads,2);
      assert.equal(retryCurrentCcd.value, !!settingsReadFault || newer !== (activeMode ?? 0));
    }
  } else if (scenario === 'startup-peer-late' || scenario === 'startup-peer-directory') {
    let held: ReturnType<typeof holdMockIpcReply> | undefined;
    beforeStartupSet = () => {
      held = holdMockIpcReply('fs.readTextFile');
      activeMode = 1;
      return { ok: false, accepted: false, reason: 'ccd_saved_mode_changed' };
    };
    const restoring = restoreRememberedCcdMode(() => true);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.ok(held?.captured());
    if (scenario === 'startup-peer-directory') repo.setSettingsDirectory('Q:/YMCC-CCD-NEW');
    else { publication++; ready(); }
    held.release(JSON.stringify({ ...original, cpu: { ...original.cpu, ccdMode: 1 } }));
    await restoring;
    assert.equal(ccdState.savedMode, undefined);
    assert.equal(ccdState.mode, 0);
    assert.equal(ccdState.busy, false);
    assert.deepEqual(modes, [2]);
    assert.equal(settingsWriteAttempts, 0);
  } else if (scenario?.startsWith('receipt-mask-')) {
    const kind = scenario.slice('receipt-mask-'.length);
    assert.ok(['manual','startup','all','canonical','high','guard-manual','guard-startup'].includes(kind));
    if (kind.startsWith('guard-')) {
      const prior = content;
      if (kind === 'guard-startup') {
        await restoreRememberedCcdMode(() => true);
        publication++; ready();
        await restoreRememberedCcdMode(() => true);
      } else {
        await refreshCcdRuntime();
        assert.equal(await selectCcdMode(2), false);
      }
      assert.deepEqual(maskRequests, ['0xFF00']);
      assert.equal(topologyReads, 2);
      assert.equal(settingsWriteAttempts, 0);
      assert.equal(content, prior);
      assert.equal(ccdState.receipt, null);
      assert.match(ccdState.notice, /重新选择/);
      assert.equal(await selectCcdMode(1), true);
      assert.deepEqual(maskRequests, ['0xFF00','0xFF']);
      assert.deepEqual(saved, [1]);
    } else if (kind === 'startup') {
      evidenceFault = { targetMask: '0xFF' };
      await restoreRememberedCcdMode(() => true);
      assert.deepEqual(maskRequests, ['0xFF00']);
      assert.deepEqual(modes, [2]);
      assert.equal(ccdState.receipt, null);
      assert.equal(ccdState.savedMode, 2);
      assert.equal(ccdState.mode, 0);
      publication++; ready();
      await restoreRememberedCcdMode(() => true);
      assert.deepEqual(modes, [2], 'do not replay a possibly accepted selection');
      assert.equal(ccdState.receipt, null);
      assert.equal(settingsWriteAttempts, 0);
    } else {
      await refreshCcdRuntime();
      if (kind === 'high') {
        // A Number comparison would round away the low-bit difference.
        evidenceFault = { targetMask: '0xFE00000000000000' };
        assert.equal(await selectCcdMode(2), false);
        assert.equal(settingsWriteAttempts, 0);
        evidenceFault = { targetMask: 'fe00000000000001' };
        assert.equal(await selectCcdMode(2), true);
        evidenceFault = { targetMask: '0xFE0000000000FF01' };
        assert.equal(await selectCcdMode(0), true);
        assert.deepEqual(saved, [2, 0]);
        assert.deepEqual(maskRequests, ['0xFE00000000000001','0xFE00000000000001','0xFE0000000000FF01']);
      } else if (kind === 'canonical') {
        for (const [mode, targetMask] of [[2,'0X000000000000ff00'],[1,'ff'],[0,'FFFF']] as const) {
          evidenceFault = { targetMask };
          assert.equal(await selectCcdMode(mode), true, targetMask);
        }
        assert.deepEqual(saved, [2,1,0]);
      } else {
        if (kind === 'all') assert.equal(await selectCcdMode(1), true);
        const prior = content;
        for (const targetMask of ['0xff','0','0xgg','0x10000000000000000','0x00ff00 ']) {
          evidenceFault = { targetMask };
          assert.equal(await selectCcdMode(kind === 'all' ? 0 : 2), false, targetMask);
          assert.equal(content, prior, targetMask);
          assert.equal(ccdState.receipt?.mode, kind === 'all' ? 1 : undefined);
        }
      }
    }
  } else if (scenario === 'receipt-invalid-startup') {
    evidenceFault = { ok: 'false' };
    await restoreRememberedCcdMode(() => true);
    assert.equal(ccdState.receipt, null);
    assert.equal(ccdState.mode, 0);
    assert.equal(ccdState.savedMode, 2);
    evidenceFault = {};
    publication++; ready();
    await restoreRememberedCcdMode(() => true);
    assert.equal(ccdState.mode, 2);
    assert.deepEqual(modes, [2], 'a live native lease must not be reissued after an invalid ACK');
    assert.equal(settingsWriteAttempts, 0);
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
  } else if (['saved-directory-change','saved-directory-peer','saved-directory-peer-retry','saved-directory-peer-replaced'].includes(scenario)) {
    const peer = scenario !== 'saved-directory-change';
    const replacedAgain = scenario.endsWith('-replaced');
    await restoreRememberedCcdMode(() => true);
    assert.deepEqual(modes, [2]);
    assert.equal(retryCurrentCcd.value, false);
    content = JSON.stringify(original);
    revision++;
    repo.setSettingsDirectory('Q:/YMCC-CCD-REPLACEMENT');
    assert.equal(retryCurrentCcd.value, true, 'the prior directory cannot confirm this selection');
    assert.equal(ccdState.savedMode, undefined);
    if (peer) leaseOffset++;
    if (scenario.endsWith('-retry') || replacedAgain) {
      refuseSave = true;
      await selectCcdMode(2);
      assert.deepEqual(modes, [2]);
      assert.equal(ccdState.saveUnconfirmed, true);
      assert.deepEqual(saved, []);
      if (replacedAgain) leaseOffset++;
      refuseSave = false;
    }
    await selectCcdMode(2);
    assert.deepEqual(saved, [2]);
    assert.deepEqual(modes, replacedAgain ? [2,2] : [2], 'saving a confirmed live mode must not replay it');
    assert.deepEqual(submittedLeases, [{ mode: 2, generation: currentGeneration() }]);
    if (peer && !replacedAgain)
      assert.equal(ccdState.receipt?.generation, undefined, 'do not reuse proof from a retired same-mode lease');
    else assert.equal(ccdState.receipt?.generation, currentGeneration());
    assert.equal(retryCurrentCcd.value, false);
  } else if (scenario === 'boot-topology-ready' || scenario === 'performance-topology-ready') {
    const drain = () => new Promise<void>(resolve => setImmediate(resolve));
    const view = scenario === 'boot-topology-ready' ? 'boot' : 'performance';
    allowWrites = false; publication++; ready();
    const stop = watchCcdSettingsTopology(view);
    await drain();
    assert.equal(topologyReads, 0);
    ccdState.busy = true;
    allowWrites = true; publication++; ready();
    await drain();
    assert.equal(topologyReads, 0);
    startupTopologyFailure = 'cache_read_failed';
    ccdState.busy = false;
    await drain();
    assert.equal(topologyReads, 1);
    assert.equal(ccdState.capability?.available, false);
    startupTopologyFailure = undefined;
    ready(); await drain();
    assert.equal(topologyReads, 1, 'no retry on duplicate Ready');
    publication++; ready(); await drain();
    assert.equal(topologyReads, 2);
    assert.equal(ccdState.capability?.available, true);
    publication++; ready(); await drain();
    assert.equal(topologyReads, 2, 'stable capability needs no repeat probe');
    stop();
    const close = watchCcdSettingsTopology(view);
    await drain();
    assert.equal(topologyReads, view === 'boot' ? 2 : 3, 'only the performance panel refreshes the live lease at entry');
    close();
    ccdState.capability = null;
    ccdState.busy = true;
    const stopDeferred = watchCcdSettingsTopology(view);
    stopDeferred();
    ccdState.busy = false; publication++; ready(); await drain();
    assert.equal(topologyReads, view === 'boot' ? 2 : 3, 'no deferred reads after leaving');
    assert.deepEqual(modes, []);
    assert.equal(settingsWriteAttempts, 0);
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
  } else if (scenario?.startsWith('same-value-commit-')) {
    activeMode = 1;
    await restoreRememberedCcdMode(() => true);
    assert.equal(ccdState.savedMode, 2);
    const unrelated = scenario === 'same-value-commit-unrelated';
    mergeBeforeCommit = latest => {
      if (unrelated) latest.cpu.lock.ac = 81;
      else if (scenario === 'same-value-commit-missing') delete latest.cpu.ccdMode;
      else latest.cpu.ccdMode = scenario === 'same-value-commit-string' ? '2' : 1;
    };
    assert.equal(await selectCcdMode(2), unrelated, 'same-value save needs the actual committed CCD field');
    assert.equal(ccdState.saveUnconfirmed, !unrelated);
    assert.equal(retryCurrentCcd.value, !unrelated);
    assert.equal(settingsWriteAttempts, 1);
    mergeBeforeCommit = undefined;
    await selectCcdMode(2);
    assert.deepEqual(modes,[2]);
    assert.equal(settingsWriteAttempts, unrelated ? 1 : 2);
    assert.equal(JSON.parse(content).cpu.ccdMode, 2);
    assert.equal(JSON.parse(content).cpu.lock.ac, unrelated ? 81 : 80);
    assert.equal(ccdState.saveUnconfirmed, false);
  } else if (scenario?.startsWith('save-only-retry-')) {
    const kind = scenario.slice('save-only-retry-'.length);
    const value = kind === 'all' || kind === 'unleased' ? 0 : 1;
    activeMode = kind === 'unleased' ? null : value;
    if (activeMode !== null) await restoreRememberedCcdMode(() => true);
    await refreshCcdRuntime();
    assert.equal(ccdState.receipt, null);
    assert.equal(ccdState.mode, value);
    assert.equal(ccdState.savedMode, activeMode === null ? undefined : 2);
    refuseSave = true;
    assert.equal(await selectCcdMode(value), false);
    assert.deepEqual(modes, []);
    assert.equal(ccdState.saveUnconfirmed, true);
    assert.equal(settingsWriteAttempts, 1);
    refuseSave = false;
    if (kind === 'unavailable') topologyAvailable = false;
    if (kind === 'replaced') { leaseOffset = 2; await refreshCcdRuntime(); }
    if (kind === 'peer') replaceBeforeCommit = 2;
    if (kind === 'refresh') await refreshCcdRuntime();
    const retire = ['closed','power','directory'].includes(kind);
    if (retire) {
      const held = holdMockIpcReply('cpu.topology');
      let open = true;
      const retry = selectCcdMode(value, () => open);
      await new Promise<void>(resolve => setImmediate(resolve));
      assert.ok(held.captured());
      if (kind === 'closed') open = false;
      if (kind === 'power') { allowWrites = false; publication++; ready(); }
      if (kind === 'directory') repo.setSettingsDirectory('Q:/YMCC-CCD-REPLACEMENT');
      held.release({ ...ccdState.capability, multiCcdConfirmed:true, coreArchitectureDetected:true, heterogeneous:false });
      await retry;
    } else await selectCcdMode(value);
    const rejected = retire || kind === 'unavailable' || kind === 'peer';
    assert.deepEqual(modes, kind === 'replaced' ? [value] : [], 'retry must not reissue a still-current affinity selection');
    assert.deepEqual(saved, rejected ? [] : [value]);
    assert.equal(JSON.parse(content).cpu.ccdMode, rejected ? 2 : value);
    assert.equal(ccdState.saveUnconfirmed, rejected && kind !== 'directory');
    assert.equal(settingsWriteAttempts, retire || kind === 'unavailable' ? 1 : 2);
    if (!rejected) assert.deepEqual(submittedLeases, [{mode:value,generation:currentGeneration()}]);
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
  } else if (scenario === 'inventory-recovery') {
    await refreshCcdRuntime();
    assert.equal(await selectCcdMode(1), true);
    const empty = { attempted: 0, verified: 0, openFailed: 0, setFailed: 0, verifyFailed: 0,
      captureFailed: 0, ownerChanged: 0, staleAborted: 0 };
    refusal = 'pending';
    evidenceFault = { reason: 'process_inventory_unavailable', backgroundRefresh: true,
      affected: { ...empty, attempted: 1, verified: 1 } };
    assert.equal(await selectCcdMode(0), false);
    assert.deepEqual(saved, [1], 'unavailable inventory cannot report verified targets');
    for (const backgroundRefresh of [true, false]) {
      evidenceFault = { reason: 'process_inventory_unavailable', affected: empty, backgroundRefresh };
      assert.equal(await selectCcdMode(0), false);
      assert.equal(ccdState.savedMode, 0);
      assert.equal(retryCurrentCcd.value, true);
      assert.match(ccdState.notice, backgroundRefresh ? /首轮未取得进程列表/ : /后台跟进未启动/);
    }
    refusal = undefined;
    evidenceFault = { backgroundRefresh: false };
    assert.equal(await selectCcdMode(0), true);
    assert.equal(retryCurrentCcd.value, false);
  } else if (scenario === 'worker-retry' || scenario === 'worker-startup') {
    const startup = scenario === 'worker-startup';
    evidenceFault = { backgroundRefresh: false };
    if (startup) {
      content = JSON.stringify({ ...original, cpu: { ...original.cpu, ccdMode: 2 } });
      await restoreRememberedCcdMode(() => true);
    } else {
      await refreshCcdRuntime();
      assert.equal(await selectCcdMode(2), false);
      assert.match(ccdState.notice, /后台跟进/);
    }
    assert.equal(ccdState.savedMode, 2);
    assert.equal(retryCurrentCcd.value, true);
    assert.match(ccdOptions.value.find(o => o.value === 2)!.label, /待确认/);
    evidenceFault = startup ? {} : { backgroundRefresh: true };
    assert.equal(await selectCcdMode(2), true);
    assert.equal(ccdState.receipt?.backgroundRefresh, startup ? undefined : true);
    assert.deepEqual(modes, [2, 2]);
    assert.equal(retryCurrentCcd.value, false);
    evidenceFault = { backgroundRefresh: false };
    assert.equal(await selectCcdMode(0), true);
    assert.equal(retryCurrentCcd.value, false);
    assert.equal(await selectCcdMode(0), false);
    assert.deepEqual(modes, [2, 2, 0]);
  } else if (scenario === 'field-receipts' || scenario === 'field-selection' || scenario === 'field-startup') {
    // Only a projected JSON topology and the same writer's managed sweeps.
    // Never read a live log, settings file, or execute an archived command.
    const { topology, receipts } = JSON.parse(readFileSync(0, 'utf8'));
    assert.ok(Array.isArray(receipts) && receipts.length && receipts.length <= 4096);
    assert.equal(topology.capability, 'cpu.ccd');
    assert.equal(topology.lease.active, false);
    replayTopology = topology;
    const startup = scenario === 'field-startup';
    if (startup) assert.equal(receipts.length, 1, 'one startup per writer');
    else await refreshCcdRuntime();
    if (!startup) assert.equal(ccdState.capability?.available, true);
    let last = 0, previousGeneration = 0;
    const transitions: number[] = [];
    for (const row of receipts) {
      assert.equal(row.event, 'cpu-ccd-application');
      for (const key of ['compiledMarker','pid','writerProcessCreation100ns']) {
        assert.ok(topology[key]);
        assert.equal(row[key], topology[key]);
      }
      assert.equal(row.origin, startup ? 'startup-restore' : 'unspecified');
      assert.equal(row.generation, ++previousGeneration);
      assert.equal(row.applicationState, 'pending');
      assert.equal(row.applied, false);
      assert.ok(Number.isInteger(row.mode) && row.mode >= 0 && row.mode <= topology.l3Domains);
      replayReceipt = row;
      const before = modes.length;
      if (startup) {
        assert.equal(row.mode, existing);
        await restoreRememberedCcdMode(() => true);
        await restoreRememberedCcdMode(() => true);
        assert.deepEqual(origins, ['startup-restore']);
        assert.deepEqual(modes, [existing]);
        assert.equal(ccdState.savedMode, existing);
        assert.equal(ccdState.mode, existing);
        assert.equal(ccdState.receipt?.applicationState, 'pending');
        assert.equal(row.affected.attempted, row.affected.verified + row.affected.openFailed + row.affected.setFailed);
        assert.equal(managedCcdVerified(ccdState.receipt), row.affected.setFailed === 0);
        assert.equal(retryCurrentCcd.value, row.affected.setFailed !== 0);
        assert.equal(settingsWriteAttempts, 0);
      } else if (scenario === 'field-receipts') {
        const result = await setCcdMode(row.mode, undefined, undefined, ccdState.capability);
        assert.equal(result.ok, true, result.msg);
        assert.equal(result.receipt?.applicationState, 'pending');
        assert.equal(managedCcdVerified(result.receipt ?? null), true);
        assert.equal(settingsWriteAttempts, 0);
      } else {
        const changed = row.mode !== last;
        assert.equal(await selectCcdMode(row.mode), changed);
        if (changed) transitions.push(row.mode);
        assert.equal(modes.length, before + Number(changed));
        assert.equal(ccdState.savedMode, row.mode);
        assert.equal(JSON.parse(content).cpu.ccdMode, row.mode);
        assert.equal(retryCurrentCcd.value, false);
        last = row.mode;
      }
      if (modes.length > before) assert.equal(maskRequests.at(-1), row.targetMask);
    }
    if (scenario === 'field-selection') {
      assert.deepEqual(modes, transitions);
      assert.deepEqual(saved, transitions);
      assert.equal(settingsWriteAttempts, transitions.length);
    } else assert.equal(modes.length, receipts.length);
    console.log(JSON.stringify({rows:receipts.length, requests:modes.length, transitions, settingsWriteAttempts}));
  } else if (scenario === 'managed-sweep') {
    await refreshCcdRuntime();
    refusal = 'pending';
    const counts = { attempted: 309, verified: 272, openFailed: 37, setFailed: 0,
      verifyFailed: 0, captureFailed: 0, staleAborted: 0, ownerChanged: 0 };
    const sweep = (mode: number) => ({
      lease: { active: true, owner: 'native.ccd', mode, generation: modes.length + 1 },
      verification: 'per_process_affinity_readback', reason: 'partial_verified_process_targets',
      backgroundRefresh: true, affected: counts,
    });
    for (const fault of [{ backgroundRefresh: false }, { lease: undefined },
      ...['setFailed', 'verifyFailed', 'captureFailed', 'staleAborted', 'ownerChanged']
        .map(key => ({ affected: { ...counts, [key]: 1 } })),
      { affected: { ...counts, verified: 271 } }, { affected: { ...counts, verified: 0, openFailed: 309 } }]) {
      evidenceFault = { ...sweep(1), ...fault };
      assert.equal(await selectCcdMode(1), false);
      assert.equal(retryCurrentCcd.value, true);
    }
    for (const mode of [1, 2, 0]) {
      evidenceFault = sweep(mode);
      assert.equal(await selectCcdMode(mode), true);
      assert.equal(ccdState.receipt?.applicationState, 'pending');
      assert.equal(ccdState.savedMode, mode);
      assert.equal(retryCurrentCcd.value, false);
      assert.doesNotMatch(ccdOptions.value.find(o => o.value === mode)!.label, /待确认/);
      const before = modes.length;
      assert.equal(await selectCcdMode(mode), false);
      assert.equal(modes.length, before);
    }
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
  } else if (scenario?.startsWith('saved-invalid-')) {
    const samples: Record<string, unknown> = {string:'2',negative:-1,range:65,fraction:1.5,null:null,object:{mode:2},peer:'1'};
    const kind = scenario.slice('saved-invalid-'.length);
    assert.ok(Object.hasOwn(samples, kind));
    const corrupt = () => {
      content = JSON.stringify({ ...original, cpu: { ...original.cpu, ccdMode:samples[kind] } });
      revision++;
    };
    if (kind === 'peer') beforeStartupSet = () => {
      corrupt();
      return {ok:false,accepted:false,reason:'ccd_saved_mode_changed'};
    };
    else corrupt();
    await restoreRememberedCcdMode(() => true);
    await refreshCcdRuntime();
    assert.equal(ccdState.mode, 0);
    assert.equal(settingsWriteAttempts, 0);
    assert.deepEqual(JSON.parse(content).cpu.ccdMode, samples[kind]);
    assert.equal(retryCurrentCcd.value, true, 'invalid preference must not block an explicit all-core repair');
    assert.equal(ccdState.savedMode, undefined);
    await selectCcdMode(0);
    assert.deepEqual(modes, kind === 'peer' ? [2] : [], 'repair cannot require a second affinity request');
    assert.deepEqual(saved, [0]);
    assert.deepEqual(submittedLeases, [{generation:0,mode:0}]);
    assert.equal(JSON.parse(content).cpu.ccdMode, 0);
    assert.deepEqual(JSON.parse(content).cpu.autostart, original.cpu.autostart);
    assert.equal(retryCurrentCcd.value, false);
    await selectCcdMode(0);
    assert.equal(settingsWriteAttempts, 1);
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
  } else if (scenario?.startsWith('topology-idle-')) {
    const kind = scenario.slice('topology-idle-'.length);
    assert(['cache','size','single','persistent','live','zero','changed','stop','superseded','rejected','read-fault','manual'].includes(kind));
    let armed = false;
    const unwatch = watchRememberedCcdStartup(() => armed);
    try {
      await new Promise<void>(resolve => setImmediate(resolve));
      armed = true;
      if (kind === 'manual') unwatch(); // Isolate the timer from the page's capability watcher.
      if (kind !== 'rejected') startupTopologyFailure = kind === 'single' ? 'single_active_ccd' :
        kind === 'size' ? 'cache_size_query_failed' : 'cache_read_failed';
      else refusal = 'failed';
      await restoreRememberedCcdMode(() => armed);
      assert.equal(mainSettingsReads,1);
      assert.equal(topologyReads,1);
      assert.deepEqual(modes,kind === 'rejected' ? [2] : []);
      if (kind !== 'persistent') startupTopologyFailure = undefined;
      if (kind === 'stop') unwatch();
      if (kind === 'live') activeMode = 1;
      if (kind === 'zero' || kind === 'changed') {
        const latest = JSON.parse(content);
        latest.cpu.ccdMode = kind === 'zero' ? 0 : 1;
        content = JSON.stringify(latest); revision++;
      }
      if (kind === 'read-fault') settingsReadFault = 'content-read-failed';
      if (kind === 'superseded') {
        publication++; ready();
        await new Promise<void>(resolve => setImmediate(resolve));
        assert.deepEqual(modes,[2]);
      }
      if (kind === 'manual') {
        await refreshCcdRuntime();
        await selectCcdMode(1);
        assert.deepEqual(modes,[1]);
      }
      const before = settingsWriteAttempts;
      await new Promise(resolve => setTimeout(resolve,['persistent','read-fault','rejected'].includes(kind) ? 2250 : 1250));
      assert.deepEqual(modes,['cache','size','superseded','rejected'].includes(kind) ? [2] :
        ['changed','manual'].includes(kind) ? [1] : []);
      if (kind !== 'manual') {
        assert.equal(mainSettingsReads,['single','stop','rejected'].includes(kind) ? 1 : 2);
        assert.equal(topologyReads,['single','stop','rejected','zero','read-fault'].includes(kind) ? 1 : 2);
        assert.deepEqual(origins,modes.map(() => 'startup-restore'));
      }
      assert.equal(settingsWriteAttempts,before);
    } finally { unwatch(); }
  } else if (scenario?.startsWith('settings-idle-')) {
    const kind = scenario.slice('settings-idle-'.length);
    assert(['recover','persistent','stop','retired','live','directory','changed','zero','manual','power','superseded'].includes(kind));
    settingsReadFault = 'content-read-failed';
    // App.vue installs the power subscription before it arms the first ordinary restore.
    let armed = false;
    const unwatch = watchRememberedCcdStartup(() => armed);
    try {
      await new Promise<void>(resolve => setImmediate(resolve));
      if (kind === 'manual') await refreshCcdRuntime();
      armed = true;
      await assert.rejects(restoreRememberedCcdMode(() => armed));
      assert.equal(mainSettingsReads,1);
      assert.equal(topologyReads,kind === 'manual' ? 1 : 0);
      if (kind !== 'persistent') settingsReadFault = undefined;
      if (kind === 'stop') unwatch();
      if (kind === 'retired') armed = false;
      if (kind === 'power') { allowWrites = false; publication++; ready(); }
      if (kind === 'superseded') {
        publication++; ready();
        await new Promise<void>(resolve => setImmediate(resolve));
        assert.deepEqual(modes,[2]);
      }
      if (kind === 'live') activeMode = 1;
      if (kind === 'directory') repo.setSettingsDirectory('Q:/YMCC-CCD-REPLACEMENT');
      if (kind === 'changed' || kind === 'zero') {
        const latest = JSON.parse(content);
        latest.cpu.ccdMode = kind === 'changed' ? 1 : 0;
        content = JSON.stringify(latest); revision++;
      }
      if (kind === 'manual') {
        await selectCcdMode(1);
        assert.deepEqual(modes,[1]);
      }
      const initialReads = mainSettingsReads;
      const initialWrites = settingsWriteAttempts;
      await new Promise(resolve => setTimeout(resolve,kind === 'persistent' ? 2250 : 1250));
      const expected = kind === 'recover' || kind === 'superseded' ? [2] : kind === 'changed' ? [1] : [];
      assert.deepEqual(modes.filter((_,i) => origins[i] === 'startup-restore'),expected);
      assert.equal(mainSettingsReads,initialReads + (['stop','retired','directory','manual','power','superseded'].includes(kind) ? 0 : 1));
      assert.equal(settingsWriteAttempts,initialWrites);
      if (kind === 'live') assert.equal(ccdState.mode,1);
    } finally { unwatch(); }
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
    assert.equal(scenario, undefined, 'unknown CCD scenario must not fall through to the startup check');
    const initialContent = content;
    // The fixture topology has two selectable domains. Both are persisted
    // one-based, while zero means no restriction and needs no startup write.
    const domain = existing === 1 || existing === 2 ? existing : 0;
    await Promise.all([restoreRememberedCcdMode(() => true), restoreRememberedCcdMode(() => true)]);
    await restoreRememberedCcdMode(() => true);
    assert.deepEqual(modes, domain ? [domain] : []);
    assert.deepEqual(origins, domain ? ['startup-restore'] : []);
    assert.equal(ccdState.mode, domain);
    if (domain) assert.equal(ccdState.savedMode, domain);
    assert.equal(settingsWriteAttempts, 0, 'startup must not resave the preference');
    assert.equal(content, initialContent);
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
