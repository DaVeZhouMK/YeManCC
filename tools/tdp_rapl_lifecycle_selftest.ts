// Real frontend TDP entry and warning consumer; every IPC is an in-memory response.
import 'vue';
import './mock-shell';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { hasScheduledTask } from '../src/scheduler';
import { runOptionalPerformanceScheduleTdp } from '../src/bridge/performanceSchedule';
import { getTdpCapabilityState } from '../src/bridge/tdpCircuitBreaker';
import { tdpRuntimeStore } from '../src/bridge/tdpRuntimeState';
import { invalidateTdpPowerSession, readTdp, setPowerControlDir, setTdp } from '../src/bridge/yeman';
import { TdpRaplUnrepresentableError } from '../src/robust/repairModel';

interface Port { __mockShellDryRun: boolean; __mockIpcResponder: (cmd: string, args: any) => unknown }
const mock = globalThis as unknown as Port;
mock.__mockShellDryRun = true;
const root = resolve(process.argv[2]);
const calls: { cmd: string; args: any }[] = [], terminalRows: { event: string }[] = [];
const files = new Map<string, string>();
const denied: string[] = [];
let available = true, phase = 'ready';
let identity: string | undefined = 'GenuineIntel';
const generation = 10;
let daemonSet: (watts: number) => unknown, cliSet: (watts: number) => unknown;
const ok = { ok: true, rc: 0 };
const observation = (watts = 127, route = 'daemon', exponent = 8) => ({
  schemaVersion: 1, requestId: route === 'cli' ? 'cli:1234:9876' : 'fixture-request', route, helperPid: 1234,
  requestedPL1W: watts, requestedPL2W: watts + 1, targetPL1W: watts, targetPL2W: watts + 1,
  stage: 'unrepresentable', rc: 6, verificationScope: 'MSR_0x610_target_fields_only', dryRun: false,
  readbackMatched: 'not-observed', intendedRaw: 'not-observed', afterRaw: 'not-observed',
  hardwareCommandReturned: false, physicalPowerVerified: false, beforeLock: false, runtimeMsrAccessible: true,
  beforeRaw: '0x002A1234007F5678', unitRaw: '0x' + exponent.toString(16).padStart(16, '0'), unitExponent: exponent, unitW: 2 ** -exponent,
});
const daemonRefused = (watts = 127, evidence: unknown = observation(watts)) => ({
  version: 1, requestId: 'fixture-request', ok: false, rc: 6, error: 'hardware_operation_failed',
  result: { vendor: 'intel', watts, msrObservation: evidence },
});
const marker = (data: unknown) => `2026-12-08 01:02:03 YMCC_TDP_OBSERVATION ${JSON.stringify(data)}`;
const directRefused = (stdout = marker(observation(127, 'cli')), exitCode = 6) => ({ exitCode, stdout: `fixture\r\n${stdout}\r\n`, stderr: '' });

mock.__mockIpcResponder = (cmd, args) => {
  calls.push({ cmd, args });
  if (cmd === 'tdp.observe') { terminalRows.push(...(args.events ?? [args])); return { ok: true }; }
  if (cmd === 'tdp.capability') return { provider: 'default', selected: false, ready: true, minPL1: 2, maxPL1: 200, cpuVendorIdentity: identity };
  if (cmd === 'power.lifecycle') return { known: true, phase, generation, publicationRevision: generation, suspendSerial: 0, observedNotificationSequence: 0, hardwareWritesAllowed: phase === 'ready', inputReady: phase === 'ready' };
  if (cmd === 'power.sourceSnapshot') return { known: true, acLine: 1, generation, revision: generation };
  if (cmd === 'registry.read' && args.name === 'VendorIdentifier') return 'GenuineIntel';
  if (cmd === 'tdpDaemon.start') return { ok: false };
  if (cmd === 'tdpDaemon.request') {
    if (args.op === 'ping') return { ok: available, rc: available ? 0 : 7 };
    if (args.op === 'set') return daemonSet(args.args.watts);
  }
  if (cmd === 'shell.run') return cliSet(Number(args.args[1]));
  if (cmd === 'settings.read') return { stamp: files.has(args.path) ? 'fixture-file' : 'missing', unchanged: false, content: files.get(args.path) ?? '' };
  if (cmd === 'settings.write') { files.set(args.path, args.content); return { ok: true, content: args.content, stamp: 'fixture-file' }; }
  if (cmd === 'fs.exists') return files.has(args.path);
  if (cmd === 'fs.readTextFile') { if (files.has(args.path)) return files.get(args.path)!; throw Error('fixture absent'); }
  if (cmd === 'fs.writeTextFileAtomic' || cmd === 'fs.writeTextFile') { files.set(args.path, args.content); return true; }
  if (cmd === 'fs.mkdir') return true;
  if (cmd === 'fs.stat') throw Error('fixture absent');
  denied.push(cmd);
  throw Error(`Unexpected offline IPC: ${cmd}`);
};

const checks: string[] = [];
const daemonWrites = () => calls.filter(c => c.cmd === 'tdpDaemon.request' && c.args.op === 'set').map(c => c.args.args.watts);
const cliWrites = () => calls.filter(c => c.cmd === 'shell.run').map(c => c.args.args);
const hasRecovery = () => hasScheduledTask('tdp-session-recovery');
const settle = () => new Promise<void>(done => setImmediate(done));
const reset = async (name: string) => {
  calls.length = terminalRows.length = 0;
  available = true; phase = 'ready'; identity = 'GenuineIntel';
  daemonSet = watts => watts === 127 ? daemonRefused() : ok;
  cliSet = watts => watts === 127 ? directRefused() : { exitCode: 0, stdout: '', stderr: '' };
  setPowerControlDir(join(root, name)); await settle();
  tdpRuntimeStore.powerMode('ac');
};
const accepted: number[] = [];
const refused: string[] = [];
const apply = (watts: number, source: 'ui' | 'autofloat' | 'schedule' = 'ui', save = false, isCurrent?: () => boolean) =>
  setTdp('ac', watts, { apply: true, save, source, isCurrent, onAccepted: n => accepted.push(n), onRaplRejection: reason => refused.push(reason) });

async function main() {
  const realNow = Date.now;
  let clock = realNow();
  Date.now = () => clock;
  try {
    await reset('daemon-proof');
    assert.equal(await setTdp('ac', 127, { apply: false, save: true }), true);
    assert.equal(await readTdp('ac'), 127);
    assert.deepEqual(daemonWrites(), []); assert.deepEqual(cliWrites(), []);
    const warning = await runOptionalPerformanceScheduleTdp('ac', 127, async () => { await apply(127, 'schedule', true); });
    await settle();
    assert.match(warning?.message ?? '', /本次未写入.*126W.*立即重试/);
    assert.equal(refused.length, 1); assert.match(refused[0], /本次未写入.*126W/);
    assert.equal(tdpRuntimeStore.get().status, 'failed'); assert.equal(getTdpCapabilityState(), 'unknown');
    assert.equal(await readTdp('ac'), 127); assert.deepEqual(accepted, []);
    assert.equal(terminalRows.some(r => r.event === 'tdp.completed'), true); // configuration-only, before the failed apply
    assert.equal(terminalRows.filter(r => r.event === 'tdp.completed').length, 1);
    assert.equal(hasRecovery(), false);
    checks.push('save-only and saved intent unchanged; clear optional schedule warning without hardware acknowledgement');
    calls.length = 0;
    await assert.rejects(apply(127, 'autofloat'), TdpRaplUnrepresentableError);
    await assert.rejects(apply(130, 'autofloat'), TdpRaplUnrepresentableError);
    assert.equal(await apply(126, 'schedule', true), true);
    assert.equal(await readTdp('ac'), 126);
    await assert.rejects(apply(127, 'autofloat'), TdpRaplUnrepresentableError);
    assert.deepEqual(daemonWrites(), [126]); assert.deepEqual(accepted, [126]);
    assert.deepEqual(cliWrites(), []); assert.equal(hasRecovery(), false);
    assert(!calls.some(c => c.cmd === 'tdpDaemon.start' || (c.cmd === 'tdpDaemon.request' && c.args.op === 'ping')));
    clock += 5000;
    await assert.rejects(apply(127), TdpRaplUnrepresentableError);
    assert.deepEqual(daemonWrites(), [126, 127]);
    checks.push('same/higher automatic requests stay held for 5s, even across a successful immediate lower edit; daemon reused');

    // A real failure after an allowed correction still backs off ALL targets.
    daemonSet = () => { throw Error('fixture response timed out after submission'); };
    await assert.rejects(apply(125), /timed out/);
    await assert.rejects(apply(124), /backoff/);
    assert.deepEqual(daemonWrites(), [126, 127, 125]); assert.deepEqual(cliWrites(), []);
    assert.equal(hasRecovery(), true);
    checks.push('unknown outcome retains global backoff, recovery and no CLI replay');

    const daemonCases: Record<string, unknown> = {
      legacy: daemonRefused(127, null), badVersion: { ...daemonRefused(), version: 2 },
      badReplyWatts: { ...daemonRefused(), result: { ...daemonRefused().result, watts: 128 } },
      wrongVendor: { ...daemonRefused(), result: { ...daemonRefused().result, vendor: 'amd' } },
      wrongId: daemonRefused(127, { ...observation(), requestId: 'old-id' }),
      wrongRoute: daemonRefused(127, observation(127, 'cli')),
      wrongTarget: daemonRefused(127, observation(128)),
      lock: daemonRefused(127, { ...observation(), stage: 'lock', beforeLock: true }),
      unreadableUnit: daemonRefused(127, { ...observation(), stage: 'unit', unitRaw: undefined }),
      impossibleOverflow: daemonRefused(127, observation(127, 'daemon', 7)),
      dryRun: daemonRefused(127, { ...observation(), dryRun: true }),
      wrote: daemonRefused(127, { ...observation(), hardwareCommandReturned: true }),
      postWriteMismatch: daemonRefused(127, { ...observation(), stage: 'readback', readbackMatched: false, afterRaw: '0x002A1234007F5678' }),
    };
    for (const [name, response] of Object.entries(daemonCases)) {
      await reset(name); daemonSet = () => response;
      await assert.rejects(apply(127), e => e instanceof Error && !(e instanceof TdpRaplUnrepresentableError) && e.message === 'hardware_operation_failed', name);
      await assert.rejects(apply(126), /backoff/, name);
      assert.deepEqual(daemonWrites(), [127]); assert.deepEqual(cliWrites(), []); assert.equal(hasRecovery(), true);
      checks.push('ordinary daemon failure: ' + name);
    }

    await reset('cli-proof'); available = false;
    await assert.rejects(apply(127), /本次未写入.*126W/);
    await assert.rejects(apply(127, 'autofloat'), TdpRaplUnrepresentableError);
    assert.equal(await apply(126), true);
    assert.deepEqual(cliWrites(), [['set', '127', '--vendor', 'intel'], ['set', '126', '--vendor', 'intel']]);
    assert.deepEqual(daemonWrites(), []); assert.equal(hasRecovery(), false);
    checks.push('completed explicit Intel CLI restores immediately after exact stdout proof');

    const validCli = marker(observation(127, 'cli'));
    const cliCases = {
      text: () => directRefused('Intel RAPL 超出范围'), malformed: () => directRefused(validCli.slice(0, -1)),
      duplicate: () => directRefused(`${validCli}\r\n${validCli}`),
      wrongPid: () => directRefused(marker({ ...observation(127, 'cli'), helperPid: 1235 })),
      wrongCliRoute: () => directRefused(marker(observation(127, 'daemon'))),
      wrongExit: () => directRefused(validCli, 7),
      stderrOnly: () => ({ exitCode: 6, stdout: '', stderr: validCli }),
      cliTimeout: () => { throw Error('fixture CLI timed out after dispatch'); },
    };
    for (const [name, response] of Object.entries(cliCases)) {
      await reset(name); available = false; cliSet = response;
      await assert.rejects(apply(127), e => e instanceof Error && !(e instanceof TdpRaplUnrepresentableError), name);
      await assert.rejects(apply(126), /backoff/, name);
      assert.equal(cliWrites().length, 1); assert.equal(hasRecovery(), true);
      checks.push('ordinary CLI failure: ' + name);
    }
    await reset('amd'); identity = 'AuthenticAMD'; available = false;
    await assert.rejects(apply(127), e => e instanceof Error && !(e instanceof TdpRaplUnrepresentableError));
    assert.equal(cliWrites()[0][2], '--vendor'); assert.equal(cliWrites()[0][3], 'amd'); assert.equal(hasRecovery(), true);
    checks.push('AMD cannot obtain Intel retry exemption');

    await reset('unknown-native-vendor'); identity = undefined; available = false;
    await assert.rejects(apply(127), TdpRaplUnrepresentableError);
    available = true; daemonSet = () => ok;
    assert.equal(await apply(127), true);
    assert.deepEqual(daemonWrites(), [127]);
    checks.push('CLI refusal cannot suppress a new daemon route with unverified native vendor');

    await reset('no-encodable'); daemonSet = watts => daemonRefused(watts, observation(watts, 'daemon', 15));
    await assert.rejects(apply(2), /没有可表示的 YMCC 档位/);
    await assert.rejects(apply(3), /没有可表示的 YMCC 档位/);
    assert.deepEqual(daemonWrites(), [2]); assert.equal(hasRecovery(), false);
    checks.push('no encodable YMCC target yields no false suggestion or writes');

    await reset('side-changed');
    await assert.rejects(apply(127), TdpRaplUnrepresentableError);
    tdpRuntimeStore.powerMode('dc');
    daemonSet = () => ok;
    assert.equal(await setTdp('dc', 127, { apply: true, save: false }), true);
    assert.deepEqual(daemonWrites(), [127, 127]);
    checks.push('AC/DC change does not inherit an old hold');

    for (const edge of ['owner', 'sleep', 'helper-session'] as const) {
      await reset('late-' + edge); let release: (data: unknown) => void = () => assert.fail('no in-flight daemon set');
      daemonSet = () => new Promise(done => { release = done; });
      let current = true;
      const pending = apply(127, 'schedule', false, () => current);
      await settle(); assert.deepEqual(daemonWrites(), [127]);
      if (edge === 'owner') current = false;
      if (edge === 'sleep') { phase = 'suspended'; invalidateTdpPowerSession('suspended'); }
      if (edge === 'helper-session') setPowerControlDir(join(root, 'replacement'));
      const recoveryFromEdge = hasRecovery(), refusalsBefore = refused.length;
      release(daemonRefused());
      assert.equal(await pending, false); await settle();
      assert.equal(hasRecovery(), recoveryFromEdge); assert.equal(refused.length, refusalsBefore); assert.equal(terminalRows.some(r => r.event === 'tdp.failed' || r.event === 'tdp.completed'), false);
      daemonSet = () => ok;
      if (edge !== 'sleep') assert.equal(await apply(127), true); // No inherited hold in successor.
      else {
        const before = daemonWrites().length;
        await assert.rejects(apply(126)); assert.equal(daemonWrites().length, before);
      }
      checks.push('late pre-write refusal ignored: ' + edge);
    }
    const wirePath = process.argv[3];
    if (wirePath) {
      // Optional round trip of the unedited receipt bytes from the Python no-MSR fixture.
      const wire = JSON.parse(readFileSync(wirePath, 'utf8'));
      await reset('exact-helper-daemon');
      daemonSet = watts => watts === 127 ? wire.daemon : ok;
      await assert.rejects(apply(127), /本次未写入.*126W/);
      assert.equal(await apply(126), true);
      assert.deepEqual(daemonWrites(), [127, 126]);
      await reset('exact-helper-cli'); available = false;
      cliSet = watts => watts === 127 ? wire.cli : { exitCode: 0, stdout: '', stderr: '' };
      await assert.rejects(apply(127), /本次未写入.*126W/);
      assert.equal(await apply(126), true);
      assert.deepEqual(cliWrites(), [['set', '127', '--vendor', 'intel'], ['set', '126', '--vendor', 'intel']]);
      checks.push('actual Python fixture CLI stdout and daemon structured receipt accepted by current frontend');
    }
    assert.deepEqual(denied, []);
  } finally { Date.now = realNow; }
  console.log(JSON.stringify({ checks, passed: checks.length, hardwareExecuted: false, io: 'in-memory IPC only' }, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => setPowerControlDir(join(root, 'finish')));
