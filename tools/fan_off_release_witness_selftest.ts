/** Runs the real bridge with an in-memory Host adapter; no device or IPC. */
import assert from 'node:assert/strict';
import { FanHostLifecycle } from '../src/bridge/fanHost';
import type { FanState } from '../src/bridge/fanApi';
import { NoIoHost } from './fixtures/fan_no_io_host';

const curve = [0, 40, 70, 100].map(tempC => ({ tempC, dutyPercent: 70 }));
const sourceGeneration = 7;

class Host extends NoIoHost {
  source = false;
  sourceEntered = false;
  sourceClosed = false;
  beforeRelease?: () => Promise<void>;
  alterRestore?: (receipt: FanState) => FanState;
  alterRelease?: (receipt: FanState) => FanState;
  stateFailure = false;
  lateLiveControl = false;

  override snapshot(): FanState {
    return { ...super.snapshot(), ...(this.source ? {
      sourceFanMode: true, sourceFanOwnerEntered: this.sourceEntered, sourceFanClosePending: false,
      sourceFanClosed: this.sourceClosed, sourceFanAutomaticReturned: this.sourceClosed,
      sourceFanGeneration: this.sourceEntered ? sourceGeneration : null,
      recoveryClaimEvidence: { sourceFanGeneration: this.sourceEntered ? sourceGeneration : null },
    } : {}) };
  }

  override async open() {
    this.sourceEntered = this.source;
    return super.open();
  }

  override async getState() {
    const state = await super.getState();
    if (this.stateFailure) throw new Error('state failure');
    return state;
  }

  override async disable() {
    const result = await super.disable();
    return this.lateLiveControl ? { ...result, hardwareWrites: true, hardwareWritesEnabled: true,
      hardwareWritesObserved: true } : result;
  }

  receipt(): FanState {
    const state = { ...this.snapshot(), hardwareWrites: false, hardwareWritesEnabled: false, hardwareWritesObserved: true };
    if (!this.source) return { ...state, oemRestoreConfirmed: true, hcRestoreCallbackReturned: true,
      oemReleaseActionKind: 'compat-route-without-scope' };
    return { ...state, recoveryClaimEvidence: { sourceFanGeneration: sourceGeneration,
      oemReleaseActionClass: 'release-action-proven', oemReleaseActionKind: 'proven-by-source-auto-register-and-terminal-close' } };
  }

  override async restoreOem() {
    this.calls.push('restore');
    if (this.source) {
      this.sourceClosed = true;
      this.opened = this.events = false;
      this.lease = null;
    }
    const receipt = this.receipt();
    return this.alterRestore?.(receipt) ?? receipt;
  }

  override async releaseControl() {
    this.calls.push('release');
    await this.beforeRelease?.();
    this.lease = null;
    this.stateName = 'AwaitingControl';
    const receipt = this.receipt();
    return this.alterRelease?.(receipt) ?? receipt;
  }
}

async function setup(source = false, applied = true) {
  const host = new Host();
  host.source = source;
  const life = new FanHostLifecycle({ enabled: true, adapter: host,
    launcher: { async start() { return { pid: 10601, executable: 'fixture.exe' }; }, async stop() {} },
    heartbeatIntervalMs: 0, readNativeActivity: async () => null,
    readNativePowerState: async () => ({ generation: 6, phase: 'ready', resumeReady: true,
      hardwareWritesAllowed: true, inputReady: true, hibernateAvailable: true }),
  });
  life.setPowerGeneration(6);
  life.observePowerBoundary('resume-ready', 6);
  await life.start({ manualRecovery: true });
  if (applied) await life.apply(curve);
  host.generation = 6;
  host.powerState = 'On';
  host.calls.length = 0;
  return { host, life };
}

let checks = 0;
async function check(name: string, run: () => Promise<void>) {
  await run();
  checks++;
  console.log('PASS ' + name);
}

async function main() {
  for (const source of [false, true]) {
    await check((source ? 'source' : 'HC') + ' emits once, preserves calls and return, and rejects repeated OFF', async () => {
      const { host, life } = await setup(source);
      const witnesses: Array<() => boolean> = [];
      const reply = await life.disable(current => witnesses.push(current));
      assert.deepEqual(host.calls, ['restore', 'release', 'state']);
      assert.deepEqual(reply, host.snapshot());
      assert.equal(witnesses.length, 1);
      assert.equal(witnesses[0](), true);
      assert.deepEqual(host.calls, ['restore', 'release', 'state'], 'predicate is zero I/O');
      await life.disable(current => witnesses.push(current));
      assert.equal(witnesses.length, 1);
      assert.equal(witnesses[0](), false);
    });
  }

  await check('the ordinary caller retains the exact cleanup trace and value', async () => {
    const { host, life } = await setup();
    assert.deepEqual(await life.disable(), host.snapshot());
    assert.deepEqual(host.calls, ['restore', 'release', 'state']);
  });

  await check('no previous control does not report a release', async () => {
    const { life } = await setup(false, false);
    let emitted = false;
    await life.disable(() => { emitted = true; });
    assert.equal(emitted, false);
  });

  for (const live of [false, true]) await check(live ? 'late live owner uses the existing restore-only reply'
    : 'intent-only cancellation keeps its original reply and stays silent', async () => {
    const { host, life } = await setup(false);
    // Local lifecycle phase lags the authenticated Host, while the power gate is awake.
    (life as unknown as { stateValue: string }).stateValue = 'suspended';
    host.lateLiveControl = live;
    let emitted = false;
    assert.deepEqual(await life.disable(current => { emitted = current(); }),
      { state: 'suspended', powerState: 'Unknown', hardwareWrites: false, hardwareWritesObserved: false });
    assert.equal(emitted, live);
    assert.deepEqual(host.calls, live ? ['disable', 'restore'] : ['disable']);
  });

  await check('power suspension keeps an already issued witness invalid after resume', async () => {
    const { life } = await setup();
    let current: (() => boolean) | undefined;
    await life.disable(witness => { current = witness; });
    assert.equal(current?.(), true);
    life.observePowerBoundary('suspending', 6);
    assert.equal(current?.(), false);
    life.observePowerBoundary('resumed', 6);
    assert.equal(current?.(), false);
  });

  const silent: [string, boolean, (host: Host) => void][] = [
    ['source never wrote', true, h => h.alterRestore = s => ({ ...s, hardwareWritesObserved: false })],
    ['HC closed without an OEM callback', false, h => h.alterRestore = s => ({ ...s,
      openCalled: false, openEventsCalled: false, hcRestoreCallbackReturned: false, oemRestoreConfirmed: false,
      hcVirtualCloseReturned: true, hcDeviceManagerStopCompleted: true,
      hcManagerFactoryLifecycle: 'Started', hcDeviceManagerLifecycle: 'Started' })],
    ['HC no-op can still expose both callback flags', false, h => h.alterRestore = s => ({ ...s,
      oemReleaseActionKind: 'not-applicable-no-write-history' })],
    ['HC previously auto-retired lease cannot be borrowed', false, h => h.alterRestore = s => ({ ...s, lease: null })],
    ['a terminal receipt that kept a lease is not release', false, h => h.alterRelease = s => ({ ...s,
      lease: { leaseId: 'another-owner', generation: 8 } })],
    ['mock does not prove real software handoff', false, h => h.alterRestore = s => ({ ...s, hostMode: 'mock-handshake' })],
    ['a stale power receipt cannot prove release', false, h => h.alterRelease = s => ({ ...s,
      powerOperationGeneration: 5, resumePhaseGeneration: 5 })],
    ['a terminal reply still enabling writes is not release', false, h => h.alterRelease = s => ({ ...s,
      hardwareWritesEnabled: true })],
  ];
  for (const [name, source, change] of silent) await check(name, async () => {
    const { host, life } = await setup(source);
    change(host);
    let emitted = false;
    await life.disable(() => { emitted = true; });
    assert.equal(emitted, false);
    assert.deepEqual(host.calls, ['restore', 'release', 'state']);
  });

  await check('state read cannot supply or replace the paired proof', async () => {
    const { host, life } = await setup();
    const ordinaryState = host.getState.bind(host);
    host.getState = async () => { await ordinaryState(); return host.receipt(); };
    host.alterRestore = s => ({ ...s, hcRestoreCallbackReturned: false });
    let emitted = false;
    await life.disable(() => { emitted = true; });
    assert.equal(emitted, false);
    assert.deepEqual(host.calls, ['restore', 'release', 'state']);
  });

  for (const failure of ['restore', 'release', 'state'] as const) await check(failure + ' failure preserves rejection and silence', async () => {
    const { host, life } = await setup();
    const fail = () => { throw new Error(failure + ' failure'); };
    if (failure === 'restore') host.alterRestore = fail;
    if (failure === 'release') host.alterRelease = fail;
    if (failure === 'state') host.stateFailure = true;
    let emitted = false;
    await assert.rejects(life.disable(() => { emitted = true; }), new RegExp(failure + ' failure'));
    assert.equal(emitted, false);
  });

  await check('a foreign source generation preserves fail-closed restore rejection', async () => {
    const { host, life } = await setup(true);
    host.alterRestore = s => ({ ...s, sourceFanGeneration: sourceGeneration + 1 });
    let emitted = false;
    await assert.rejects(life.disable(() => { emitted = true; }), /SOURCE_FAN_GENERATION_MISMATCH/);
    assert.equal(emitted, false);
    assert.deepEqual(host.calls, ['restore']);
  });

  for (const change of ['ON', 'power', 'process'] as const) await check(change + ' supersedes a late in-flight release', async () => {
    const { host, life } = await setup();
    host.beforeRelease = async () => {
      if (change === 'ON') life.stagePendingControlCurve(curve);
      if (change === 'power') life.observePowerBoundary('resuming', 6);
      if (change === 'process') (life as unknown as { process: object }).process = { pid: 10601 };
    };
    let emitted = false;
    await life.disable(() => { emitted = true; });
    assert.equal(emitted, false);
    assert.deepEqual(host.calls, ['restore', 'release', 'state']);
  });

  await check('observer failure does not change the lifecycle result', async () => {
    const { host, life } = await setup();
    for (const observer of [() => { throw new Error('observer'); }, async () => { throw new Error('async observer'); }]) {
      if (!life.hasControlIntent) await life.apply(curve);
      let called = false;
      assert.deepEqual(await life.disable(() => { called = true; return observer(); }), host.snapshot());
      assert(called);
    }
  });
  console.log(JSON.stringify({ ok: true, checks, scope: 'real FanHostLifecycle with in-memory adapter only' }));
}

void main().catch(error => { console.error(error); process.exitCode = 1; });
