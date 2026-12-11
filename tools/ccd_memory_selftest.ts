// Actual CCD bridge and settings repository, with memory-only IPC.
import assert from 'node:assert/strict';
import 'vue'; // Initialize Vue before the mock shell installs its minimal document.
import './mock-shell';
import { captureSharedPowerPublicationPermit, onSharedPowerLifecycle } from '../src/bridge/powerLifecycleState';
import { emitMockIpcEvent } from './mock-shell';
import * as repo from '../src/bridge/settingsRepository';
import { ccdState, refreshCcdRuntime, restoreRememberedCcdMode, selectCcdMode } from '../src/bridge/ccdRuntime';

async function main() {
  const original = repo.normalizeSettings({ cpu: { autostart: { ccd: { enabled: true, mode: 1 } }, lock: { ac: 80 } } });
  let content = JSON.stringify(original), revision = 1, activeMode: number | null = null;
  let refuseSave = false, refusal: string | undefined, allowWrites = true, publication = 1;
  const modes: number[] = [], saved: number[] = [];
  const power = () => ({
    known: true, phase: 'ready', generation: 1, suspendSerial: 0,
    observedNotificationSequence: 0, notificationPending: false, publicationRevision: publication, hardwareWritesAllowed: allowWrites,
  });
  const ready = () => emitMockIpcEvent('power.lifecycleChanged', power());
  Object.assign(globalThis, {
    __mockShellDryRun: true,
    __mockIpcResponder(cmd: string, args: any) {
      if (cmd === 'power.lifecycle') return power();
      if (cmd === 'settings.read') return args.path === repo.SETTINGS_FILE
        ? { content, stamp: String(revision) } : { content: '', stamp: 'missing' };
      if (cmd === 'fs.exists') return args.path === repo.SETTINGS_FILE;
      if (cmd === 'fs.readTextFile' && args.path === repo.SETTINGS_FILE) return content;
      if (cmd === 'settings.write') {
        assert.equal(args.path, repo.SETTINGS_FILE);
        assert.deepEqual(args.powerScope, [1, 0, 0]);
        assert.equal(args.powerPublicationRevision, publication);
        if (refuseSave) return { ok: false, error: 'memory write refused' };
        content = args.content;
        saved.push(JSON.parse(content).cpu.ccdMode);
        return { ok: true, content, stamp: String(++revision) };
      }
      if (cmd === 'cpu.topology') return {
        supported: true, available: true, performanceSupported: true, multiCcdConfirmed: true,
        coreArchitectureDetected: true, heterogeneous: false, operation: 'process_affinity',
        mechanism: 'fixture', effectScope: 'fixture', physicalCcdPowerOff: false, topologySource: 'fixture',
        l3Domains: 2, logical: 16, physical: 8, ccdMasks: ['ff', 'ff00'],
        domains: [{ index: 1, mask: 'ff', logical: 8 }, { index: 2, mask: 'ff00', logical: 8 }],
        lease: { owner: 'fixture', active: activeMode !== null, mode: activeMode ?? 0, generation: activeMode === null ? 0 : modes.length + 1 },
      };
      if (cmd === 'cpu.setCcdMode') {
        assert.deepEqual(args.powerScope, [1, 0, 0]);
        assert.equal(args.powerPublicationRevision, publication);
        modes.push(args.mode);
        if (refusal === 'rejected') return { ok: false, error: 'fixture rejection' };
        activeMode = args.mode;
        return {
          ok: true, accepted: true, requestId: `fixture-${modes.length}`, generation: modes.length,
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
  if (scenario === 'manual-wins') {
    await refreshCcdRuntime();
    const startup = restoreRememberedCcdMode(() => true);
    assert.equal(await selectCcdMode(1), true);
    await startup;
    assert.deepEqual(modes, [1]);
    assert.deepEqual(saved, [1]);
  } else if (scenario === 'pending') {
    await refreshCcdRuntime();
    refusal = 'pending';
    assert.equal(await selectCcdMode(2), false);
    assert.deepEqual(modes, [2]);
    assert.deepEqual(saved, [2]);
    assert.equal(ccdState.receipt?.applicationState, 'pending');
    assert.equal(ccdState.savedMode, 2);
  } else if (scenario === 'live-lease') {
    activeMode = 1;
    await restoreRememberedCcdMode(() => true);
    assert.equal(ccdState.mode, 1);
    assert.deepEqual(modes, []);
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
