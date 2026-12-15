import {
  FanHostLifecycle,
  evaluateFanDeviceGate,
  isLegacyUnauthenticatedFanHostHealth,
  resolveFanEntryAction,
  resolveFanHostConfig,
  resolveFanHostDeployment,
  type FanHostDeploymentIo,
  type FanHostLauncher,
  type FanHostProcess,
} from '../src/bridge/fanHost';
import type { FanApiAdapter, FanHandshake, FanLease, FanNode, FanPreset, FanState } from '../src/bridge/fanApi';
import { FanApiError } from '../src/bridge/fanApi';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash, webcrypto } from 'node:crypto';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { tmpdir } from 'node:os';
import { join, resolve as resolvePath } from 'node:path';
import { unlinkSync, renameSync } from 'node:fs';

let lifecycleAssertions = 0;
const assert = (condition: unknown, message: string): asserts condition => {
  lifecycleAssertions += 1;
  if (!condition) throw new Error(message);
};

/**
 * FAN-927 §3（2026-09-27 用户批准）：自动唤醒现在**先判意图**——本 run 没有已确认的活动控制
 * 意图时就 NoWork（零 HTTP/零进程/零启动/零等待）。本文件绝大多数用例验证的是"**已有**活动
 * 意图时"的恢复准入/重放/租约语义，因此统一注入一份 test-only 的 native 活动快照
 * （生产实现是 `app.fanActivity()`，node 自测没有 native IPC）。
 * 证据来源因此与被测判据一致：允许恢复的开关就是生产那条意图门，而不是绕过它。
 * 需要验证"无意图 ⇒ NoWork"的用例请直接 `newFanLifecycle({ ..., readNativeActivity: async () => null })`。
 */
const ACTIVE_NATIVE_INTENT = async () => ({
  schemaVersion: 1,
  active: true,
  recoverable: false,
  revision: 1,
  curve: [] as Array<{ tempC: number; dutyPercent: number }>,
});
function newFanLifecycle(options: ConstructorParameters<typeof FanHostLifecycle>[0]): FanHostLifecycle {
  return new FanHostLifecycle({ readNativeActivity: ACTIVE_NATIVE_INTENT, ...options });
}

function state(name = 'Ready'): FanState {
  return {
    state: name,
    hardwareWrites: false,
    hardwareWritesObserved: false,
    // Every cleanup endpoint in the real Host must explicitly attest OEM
    // ownership. Make the fake adapter model the same contract so a missing
    // field can never be accepted accidentally by lifecycle regression tests.
    oemRestoreConfirmed: ['OEM', 'Released', 'Closed', 'Stopped', 'AwaitingControl', 'Suspended'].includes(name),
  };
}

class FakeAdapter implements FanApiAdapter {
  readonly enabled = true;
  readonly calls: string[] = [];
  enableFailures = 0;
  enableFailureMessage = 'TRANSIENT_WRITE_FAILURE';
  openFailures = 0;
  openEventsFailures = 0;
  handshakeFailures = 0;
  suspendFailures = 0;
  restoreFailures = 0;
  closeFailures = 0;
  closePendingOnce = false;
  recoveryStateAfterRestoreFailure: string | null = null;
  recoveryStateAfterCloseFailure: string | null = null;
  remoteTelemetry = false;
  closeSessionOnEnableFailure = false;
  closeSessionOnOpenEventsFailure = false;
  closeBoundaryWithoutHardwareCallbackOnEnableFailure = false;
  private closedHcBoundaryAfterEnableFailure = false;
  private remoteOpen = false;
  private remoteOpenEvents = false;
  private cleanupPendingReads = 0;
  private pendingCloseCompleted = false;
  private recoveryState: string | null = null;
  heartbeatFailures = 0;
  heartbeatFailureMessage = 'LEASE_INVALID';
  heartbeatFailureError: Error | null = null;
  unconfirmedCleanupResponses = false;
  directHcCloseWithoutHardwareCallback = false;
  autoHostResume = false;
  routeLossClosesHost = false;
  private autoResumePolls = 0;
  autoResumeCurve: readonly FanNode[] = [];
  readonly handshakeTimeouts: Array<number | undefined> = [];
  readonly stateTimeouts: Array<number | undefined> = [];
  handshakeResult: FanHandshake = {
    ok: true,
    supported: true,
    deviceClass: 'HandheldCompanion.Devices.GPDWin5',
    fanRouteWriteReady: true,
    deviceIdentity: { manufacturer: 'GPD', model: 'G1618-05', product: 'G1618-05', bios: '2.20' },
  };
  lease: FanLease = { leaseId: 'lease-1', generation: 1 };
  async handshake(timeoutMs?: number) {
    this.calls.push('handshake');
    this.handshakeTimeouts.push(timeoutMs);
    if (this.handshakeFailures-- > 0) throw new Error('HANDSHAKE_TRANSIENT_FAILURE');
    return this.handshakeResult;
  }
  async getState(timeoutMs?: number) {
    this.calls.push('state');
    this.stateTimeouts.push(timeoutMs);
    if (this.autoHostResume) {
      this.autoResumePolls += 1;
      if (this.autoResumePolls < 2) return state('Resuming');
      const resumed = state('Ready');
      resumed.protocolVersion = '2';
      resumed.hardwareWritesEnabled = true;
      resumed.activeCurve = this.autoResumeCurve;
      resumed.openCalled = true;
      resumed.openEventsCalled = true;
      resumed.lease = { leaseId: 'resume-lease-1', generation: 1 };
      resumed.leaseGeneration = 1;
      return resumed;
    }
    if (this.cleanupPendingReads > 0) {
      this.cleanupPendingReads -= 1;
      const pending = state('Closed');
      pending.hcCloseCleanupPending = true;
      if (this.cleanupPendingReads === 0) this.pendingCloseCompleted = true;
      return pending;
    }
    if (this.recoveryState) {
      const recovered = state(this.recoveryState);
      if (this.recoveryState === 'AwaitingControl' && this.routeLossClosesHost) {
        recovered.oemRestoreConfirmed = false;
        recovered.hcVirtualCloseReturned = true;
        recovered.hcDeviceManagerStopCompleted = true;
        recovered.openCalled = false;
        recovered.openEventsCalled = false;
      }
      return this.withRemoteSession(recovered);
    }
    if (this.pendingCloseCompleted) return this.withRemoteSession(state('Stopped'));
    // 920 F-3 保真度：真实 Host 的 /api/state **始终**返回 openCalled /
    // openEventsCalled（Program.cs L5527-5528 / L6747-6748），前端正是靠它
    // 在失败后回灌会话标志。替身此前只在 open/openEvents/enable/cleanup 响应里
    // 写这两个字段，等于把 Host 的权威快照弱化成“成功路径才有”——那会让
    // F-3 无法被任何场景检出。这里补齐为与真实 Host 一致。
    return this.withRemoteSession(state());
  }
  async enable(_nodes: readonly FanNode[]) {
    this.calls.push('enable');
    if (this.enableFailures-- > 0) {
      if (this.closeSessionOnEnableFailure) {
        this.remoteOpen = false;
        this.remoteOpenEvents = false;
        if (this.closeBoundaryWithoutHardwareCallbackOnEnableFailure)
          this.closedHcBoundaryAfterEnableFailure = true;
      }
      throw new Error(this.enableFailureMessage);
    }
    return this.withRemoteSession(state('Applied'));
  }
  lastPresetNodes: readonly FanNode[] | undefined;
  async applyPreset(_name: FanPreset, _leaseId?: string, nodes?: readonly FanNode[]) { this.calls.push('preset'); this.lastPresetNodes = nodes; return state('Applied'); }
  async disable() { this.calls.push('disable'); return this.cleanupState('OEM'); }
  async open() {
    this.calls.push('open');
    if (this.openFailures-- > 0) throw new Error('OPEN_PARTIAL_FAILURE');
    this.remoteOpen = true;
    this.remoteOpenEvents = false;
    return this.withRemoteSession(state('Open'));
  }
  async openEvents() {
    this.calls.push('open-events');
    if (this.openEventsFailures-- > 0) {
      if (this.closeSessionOnOpenEventsFailure) {
        this.remoteOpen = false;
        this.remoteOpenEvents = false;
      }
      throw new Error('OPEN_EVENTS_FAILURE');
    }
    this.remoteOpenEvents = true;
    return this.withRemoteSession(state('Events'));
  }
  async acquireControl() { this.calls.push('acquire'); return this.lease; }
  async heartbeat(_leaseId: string) {
    this.calls.push('heartbeat');
    if (this.heartbeatFailures-- > 0) {
      if (this.routeLossClosesHost && /HC_SESSION_ROUTE_LOST|HC_SESSION_UNAVAILABLE|LEASE_INVALID/i.test(this.heartbeatFailureMessage)) {
        // Model the resident C# recovery owner: the failed HID marker stops
        // writes, then one virtual Close/unbind returns AwaitingControl before
        // the bridge is allowed to probe/reopen the route.
        this.remoteOpen = false;
        this.remoteOpenEvents = false;
        this.recoveryState = 'AwaitingControl';
        this.pendingCloseCompleted = true;
      }
      throw this.heartbeatFailureError ?? new Error(this.heartbeatFailureMessage);
    }
    return this.lease;
  }
  async releaseControl(_leaseId: string) { this.calls.push('release'); return this.cleanupState('Released'); }
  async restoreOem(_leaseId?: string) {
    this.calls.push('restore');
    if (this.closedHcBoundaryAfterEnableFailure) {
      const recovered = state('AwaitingControl');
      recovered.oemRestoreConfirmed = false;
      recovered.hcVirtualCloseReturned = true;
      recovered.hcDeviceManagerStopCompleted = true;
      recovered.openCalled = false;
      recovered.openEventsCalled = false;
      this.closedHcBoundaryAfterEnableFailure = false;
      return recovered;
    }
    if (this.restoreFailures-- > 0) {
      if (this.recoveryStateAfterRestoreFailure) this.recoveryState = this.recoveryStateAfterRestoreFailure;
      throw new Error('RESTORE_TRANSIENT_FAILURE');
    }
    return this.cleanupState('OEM');
  }
  async suspend(_request: { generation: number; source: string; leaseId?: string; reason?: string }) {
    this.calls.push('suspend');
    if (this.suspendFailures-- > 0) throw new Error('SUSPEND_TRANSIENT_FAILURE');
    if (this.directHcCloseWithoutHardwareCallback) {
      const suspended = state('Suspended');
      suspended.oemRestoreConfirmed = false;
      suspended.hcVirtualCloseReturned = true;
      suspended.hcDeviceManagerStopCompleted = false;
      return suspended;
    }
    return state('Suspended');
  }
  async resume() {
    this.calls.push('resume');
    if (this.autoHostResume) { this.autoResumePolls = 0; return state('Resuming'); }
    return state('Resumed');
  }
  async close() {
    this.calls.push('close');
    if (this.closeFailures-- > 0) {
      if (this.recoveryStateAfterCloseFailure) this.recoveryState = this.recoveryStateAfterCloseFailure;
      throw new Error('CLOSE_TRANSIENT_FAILURE');
    }
    if (this.closePendingOnce) {
      this.closePendingOnce = false;
      this.cleanupPendingReads = 1;
      this.pendingCloseCompleted = false;
      const pending = state('Closed');
      pending.hcCloseCleanupPending = true;
      return pending;
    }
    this.remoteOpen = false;
    this.remoteOpenEvents = false;
    return this.cleanupState('Stopped');
  }
  async shutdown() { this.calls.push('shutdown'); }
  private withRemoteSession(result: FanState): FanState {
    if (this.remoteTelemetry) {
      result.openCalled = this.remoteOpen;
      result.openEventsCalled = this.remoteOpenEvents;
    }
    return result;
  }
  private cleanupState(name: string): FanState {
    const result = state(name);
    if (this.directHcCloseWithoutHardwareCallback && name === 'Stopped') {
      result.oemRestoreConfirmed = false;
      result.hcVirtualCloseReturned = true;
      result.hcDeviceManagerStopCompleted = true;
    }
    if (this.unconfirmedCleanupResponses) delete result.oemRestoreConfirmed;
    return this.withRemoteSession(result);
  }
}

class FakeLauncher implements FanHostLauncher {
  readonly calls: string[] = [];
  async start(_config: ReturnType<typeof resolveFanHostConfig>): Promise<FanHostProcess> {
    this.calls.push('start');
    return { pid: 1234, executable: 'fake-host.exe' };
  }
  async stop(_process: FanHostProcess): Promise<void> { this.calls.push('stop'); }
}

/** FAN-927 §5.1：报告"已成会话仍活着"的宿主快照（渲染器重建后只接上、不重开 HC）。 */
class LiveSessionAdapter extends FakeAdapter {
  async getState(_timeoutMs?: number): Promise<FanState> {
    this.calls.push('state');
    const live = state('Ready');
    live.protocolVersion = '2';
    live.hardwareWritesEnabled = true;
    live.openCalled = true;
    live.openEventsCalled = true;
    return live;
  }
}

class ExpiringLeaseAdapter extends FakeAdapter {
  readonly hostPresetCurve: FanNode[] = [{ tempC: 0, dutyPercent: 10 }, { tempC: 40, dutyPercent: 35 }, { tempC: 70, dutyPercent: 65 }, { tempC: 100, dutyPercent: 95 }];
  lastEnabledNodes: FanNode[] = [];
  async enable(nodes: readonly FanNode[]) {
    const reply = await super.enable(nodes);
    this.lastEnabledNodes = nodes.map(node => ({ ...node }));
    return reply;
  }
  async applyPreset(name: FanPreset, leaseId?: string, nodes?: readonly FanNode[]) {
    const reply = await super.applyPreset(name, leaseId, nodes);
    return { ...reply, activeCurve: (nodes ?? this.hostPresetCurve).map(node => ({ ...node })) };
  }
  powerGeneration = 0;
  async getState(timeoutMs?: number): Promise<FanState> {
    return { ...await super.getState(timeoutMs), protocolVersion: 2, powerState: 'On',
      hardwareWritesEnabled: true, controlAccepting: true,
      resumePhaseGeneration: this.powerGeneration, powerOperationGeneration: this.powerGeneration,
      powerOperationAttempt: 1, powerOperationStatus: 'completed' };
  }
  private nextLease = 1;
  async acquireControl() {
    this.calls.push('acquire');
    return { leaseId: `lease-${this.nextLease++}`, generation: this.nextLease };
  }
  async heartbeat(_leaseId: string) {
    this.calls.push('heartbeat-invalid');
    throw new Error('LEASE_INVALID');
  }
}

/** 支持会话令牌重绑的适配器：现行启动握手唯一允许的那一次重试前提
 * （fanHost.ts startInternal 的 handshake-retry 分支要求 setSessionToken 存在）。 */
class TokenRebindAdapter extends FakeAdapter {
  readonly tokenRebinds: string[] = [];
  setSessionToken(token: string): void { this.tokenRebinds.push(token); }
}


/** Existing A deployment assertions, selected without lifecycle/HC startup. */
async function originalDeploymentRecordCases(base = tmpdir()): Promise<void> {
    const root = mkdtempSync(join(base, 'fan927-deploy-'));
    const payloadRoot = join(root, 'PowerControl', 'fan-host-v2');
    const runtimeRoot = join(root, 'PowerControl', 'handheldcompanion-runtime', 'HC-CANDIDATE-0.32.4.0-06c0b954-20260902');
    const stateRoot = join(root, 'state');
    mkdirSync(payloadRoot, { recursive: true });
    mkdirSync(runtimeRoot, { recursive: true });
    mkdirSync(stateRoot, { recursive: true });
    const runtimeId = 'HC-CANDIDATE-0.32.4.0-06c0b954-20260902';
    const payloadManifestPath = join(payloadRoot, 'YeManFanHost.payload.json');
    const runtimeManifestPath = join(runtimeRoot, 'HandheldCompanion.runtime.json');
    writeFileSync(payloadManifestPath, JSON.stringify({
      schemaVersion: 2,
      runtimeManifest: `..\\handheldcompanion-runtime\\${runtimeId}\\HandheldCompanion.runtime.json`,
      runtimeId,
      files: [{ path: 'YeManFanHost.dll', sha256: 'a'.repeat(64) }],
    }));
    writeFileSync(runtimeManifestPath, JSON.stringify({
      schemaVersion: 1, runtimeId, files: [{ path: 'HandheldCompanion.dll', sha256: 'b'.repeat(64) }],
    }));
    const sha256FileSync = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
    const recordPath = join(stateRoot, 'YeManFanHost.deployment.json');
    const writeRecord = (overrides: Record<string, unknown> = {}) => writeFileSync(recordPath, JSON.stringify({
      schemaVersion: 1,
      validationRulesVersion: 1,
      payloadRoot: payloadRoot.replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase(),
      runtimeRoot: runtimeRoot.replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase(),
      payloadManifestSha256: sha256FileSync(payloadManifestPath),
      runtimeManifestSha256: sha256FileSync(runtimeManifestPath),
      runtimeId,
      result: 'ok',
      ...overrides,
    }));
    const config = resolveFanHostConfig(join(root, 'PowerControl'));
    config.hcRuntimeDirectory = runtimeRoot;
    config.hcAssemblyPath = join(runtimeRoot, 'HandheldCompanion.dll');
    const counters = { exists: 0, readPaths: [] as string[], hashPaths: [] as string[], installerRuns: 0, installerCalls: 0 };
    const io: FanHostDeploymentIo = {
      exists: async (path) => { counters.exists += 1; return existsSync(path); },
      readTextFile: async (path) => { counters.readPaths.push(path); return readFileSync(path, 'utf8'); },
      sha256File: async (path) => { counters.hashPaths.push(path); return sha256FileSync(path); },
      runInstaller: async () => {
        counters.installerCalls += 1;
        // 模拟安装脚本的完整验证：只有它成功才会写出部署记录。
        if (counters.installerRuns++ === 0) writeRecord();
      },
    };
    // 记录命中：必须**零安装器调用**，且只对两个小清单取摘要（不遍历依赖目录、不读 DLL）。
    writeRecord();
    counters.readPaths.length = 0; counters.hashPaths.length = 0;
    assert(await resolveFanHostDeployment(config, stateRoot, io) === 'record-hit',
      'a matching deployment record must take the fast path');
    assert(counters.installerCalls === 0,
      `a matching deployment record must never run the installer (calls=${counters.installerCalls})`);
    assert(counters.hashPaths.length === 2 &&
      counters.hashPaths.every((path) => path === payloadManifestPath || path === runtimeManifestPath),
    `the fast path may hash only the two small manifests (hashed=${counters.hashPaths.length})`);
    assert(counters.readPaths.every((path) => path === payloadManifestPath || path === runtimeManifestPath || path === recordPath),
      `the fast path must not read dependency files (read=${counters.readPaths.join(',')})`);
    // 便携包/旧安装（记录缺失）：恰好一次完整初始化，成功后即可继续。
    const absentRoot = join(root, 'state-absent');
    mkdirSync(absentRoot, { recursive: true });
    counters.installerCalls = 0; counters.installerRuns = 0;
    const absentIo: FanHostDeploymentIo = { ...io, runInstaller: async () => {
      counters.installerCalls += 1;
      writeFileSync(join(absentRoot, 'YeManFanHost.deployment.json'), readFileSync(recordPath));
    } };
    assert(await resolveFanHostDeployment(config, absentRoot, absentIo) === 'initialized',
      'a portable/legacy install without a record must initialize exactly once');
    assert(counters.installerCalls === 1,
      `a missing record must run the full validation exactly once (calls=${counters.installerCalls})`);
    // 记录不匹配（包代描述变更）：同样只允许一次重新验证。
    writeRecord({ runtimeId: 'HC-CANDIDATE-0.0.0.0-deadbeef-20990101' });
    counters.installerCalls = 0;
    counters.installerRuns = 0;
    assert(await resolveFanHostDeployment(config, stateRoot, io) === 'initialized',
      'a stale package-generation record must trigger one revalidation');
    assert(counters.installerCalls === 1,
      `an identity mismatch must run the full validation exactly once (calls=${counters.installerCalls})`);
    // 安装器没有产出匹配记录 ⇒ 必须诚实拒绝，不能放行启动。
    writeRecord({ result: 'failed' });
    let refused = false;
    try { await resolveFanHostDeployment(config, stateRoot, { ...io, runInstaller: async () => { counters.installerCalls += 1; } }); }
    catch { refused = true; }
    assert(refused, 'a missing/unowned deployment record after validation must refuse to start');

}

/** Exact existing deployment-consumer selection. Never enters Host/lifecycle main. */
async function deploymentConfigOnly(): Promise<void> {
  const at = process.argv.indexOf('--deployment-config');
  const output = process.argv[at + 1];
  if (!output || !/^(?:[a-z]:[\\/]|\\\\)/i.test(output)) throw Error('Deployment config requires an explicit owned absolute Evidence root');
  if (existsSync(output)) throw Error('Preserve prior output; choose a fresh owned directory');
  mkdirSync(output, { recursive: true });
  const caseAt = process.argv.indexOf('--case-filter'), filter = caseAt < 0 ? '' : process.argv[caseAt + 1];
  const sourceNames = ['src/bridge/fanHost/deployment.ts','src/bridge/fanHost/startupConfiguration.ts','src/bridge/fanDiagnostics.ts','tools/fan_host_lifecycle_selftest.ts'];
  const pins = () => sourceNames.map(name => ({ path: resolvePath(name), sha256: createHash('sha256').update(readFileSync(name)).digest('hex') }));
  const inputs = pins(), started = performance.now(), cases: Array<Record<string, unknown>> = [], skipped: string[] = [];
  const check = async (name: string, fn: () => Promise<void>) => { if (filter && !name.includes(filter)) { skipped.push(name); return; } try { await fn(); cases.push({ name, ok: true }); } catch (error) { cases.push({ name, ok: false, error: String(error instanceof Error ? error.stack : error) }); } };
  const rejected = async (fn: () => Promise<unknown>) => { let failed = false; try { await fn(); } catch { failed = true; } assert(failed, 'Untrusted deployment was accepted'); };
  function fixture() {
    const root = mkdtempSync(join(output, 'owned-')), payload = join(root,'PowerControl','fan-host-v2'), runtimeId = 'YMCC-DEVICECORE-20261018-v1', runtime = join(root,'PowerControl','handheldcompanion-runtime',runtimeId), state = join(root,'state');
    for (const p of [payload,runtime,state]) mkdirSync(p,{recursive:true});
    const payloadPath = join(payload,'YeManFanHost.payload.json'), runtimePath = join(runtime,'HandheldCompanion.runtime.json'), recordPath = join(state,'YeManFanHost.deployment.json');
    const payloadDoc: any = {schemaVersion:2,runtimeManifest:'..\\handheldcompanion-runtime\\'+runtimeId+'\\HandheldCompanion.runtime.json',runtimeId,files:[{path:'YeManFanHost.dll',sha256:'a'.repeat(64)}],unknown:{keep:'payload'}}, runtimeDoc: any = {schemaVersion:1,runtimeId,files:[{path:'HandheldCompanion.dll',sha256:'b'.repeat(64)}],unknown:{keep:'runtime'}};
    writeFileSync(payloadPath,JSON.stringify(payloadDoc));writeFileSync(runtimePath,JSON.stringify(runtimeDoc));
    const safe = (p: string) => { const n=resolvePath(p.replace(/\\/g,'/'));assert(n.startsWith(root+'\\') || n.startsWith(root+'/'),'IO outside owned root');return n; };
    const hash = (p: string) => createHash('sha256').update(readFileSync(safe(p))).digest('hex');
    const normal = (p: string) => p.replace(/[\\/]+$/,'').replace(/\//g,'\\').toLowerCase();
    const config=resolveFanHostConfig(join(root,'PowerControl'));config.hcRuntimeDirectory=runtime;config.hcAssemblyPath=join(runtime,'HandheldCompanion.dll');
    const record = (extra: Record<string,unknown>={}) => ({schemaVersion:1,validationRulesVersion:1,payloadRoot:normal(payload),runtimeRoot:normal(runtime),payloadManifestSha256:hash(payloadPath),runtimeManifestSha256:hash(runtimePath),runtimeId,result:'ok',payloadFileCount:1,runtimeFileCount:1,deployedAtUtc:'2026-11-01T00:00:00.000Z',unknown:{keep:'record'},...extra});
    const writeRecord = (extra: Record<string,unknown>={}) => { const temp=recordPath+'.owned-stage';writeFileSync(temp,JSON.stringify(record(extra)));renameSync(temp,recordPath); };
    const calls={installer:0,hashes:[] as string[],reads:[] as string[],hardware:0};
    const io: FanHostDeploymentIo={exists:async p=>existsSync(safe(p)),readTextFile:async p=>{calls.reads.push(p);return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(readFileSync(safe(p)));},sha256File:async p=>{calls.hashes.push(p);return hash(p);},runInstaller:async()=>{calls.installer++;writeRecord();}};
    writeRecord();return{root,payload,runtime,state,payloadPath,runtimePath,recordPath,payloadDoc,runtimeDoc,record,writeRecord,config,calls,io,run:()=>resolveFanHostDeployment(config,state,io)};
  }
  await check('deployment-config: valid record and BOM retain unknown metadata with two-manifest fast path',async()=>{
    const f=fixture();const raw='\uFEFF'+JSON.stringify(f.record());writeFileSync(f.recordPath,raw);assert(await f.run()==='record-hit','Legal BOM record missed');assert(f.calls.installer===0,'Fast hit ran installer');assert(f.calls.hashes.length===2,'Fast hit hashed more than two manifests');assert(f.calls.reads.every(p=>/payload\.json$|runtime\.json$|deployment\.json$/.test(p)),'Read dependency files');assert(readFileSync(f.recordPath,'utf8')===raw,'Legal unknowns or BOM overwritten');
  });
  await check('deployment-config: corrupt types duplicate UTF depth and oversize never become initializer permission',async()=>{
    const f=fixture(),base=f.record();const bads=['','{','null','[]',JSON.stringify({...base,schemaVersion:'1'}),JSON.stringify({...base,validationRulesVersion:'1'}),'{"result":"failed",'+JSON.stringify(base).slice(1),JSON.stringify({...base,unknown:'\ud800'}),JSON.stringify({...base,payloadRoot:42}),JSON.stringify({...base,payloadFileCount:'1'}),' '.repeat(65537)];
    for(const raw of bads){writeFileSync(f.recordPath,raw);f.calls.installer=0;await rejected(f.run);assert(f.calls.installer===0,'Malformed record authorized installer');assert(readFileSync(f.recordPath,'utf8')===raw,'Malformed original lost');}
    writeFileSync(f.recordPath,Buffer.from([0xc3,0x28]));await rejected(f.run);assert(f.calls.installer===0,'Bad UTF authorized installer');
  });
  await check('deployment-config: future schema and future validation keep originals without downgrade',async()=>{
    for(const extra of [{schemaVersion:2},{validationRulesVersion:2}]){const f=fixture(),raw=JSON.stringify(f.record(extra));writeFileSync(f.recordPath,raw);await rejected(f.run);assert(f.calls.installer===0,'Future record authorized overwrite');assert(readFileSync(f.recordPath,'utf8')===raw,'Future original lost');}
  });
  await check('deployment-config: IO refusal is not missing and explicit retry can recover',async()=>{
    const f=fixture(),read=f.io.readTextFile;f.io.readTextFile=async(p,max)=>{if(p.endsWith('deployment.json'))throw Error('owned sharing refusal');return read(p,max);};await rejected(f.run);assert(f.calls.installer===0,'Read refusal treated as missing');f.io.readTextFile=read;assert(await f.run()==='record-hit','Explicit retry did not recover');const exists=f.io.exists;f.io.exists=async p=>{if(p.endsWith('deployment.json'))throw Error('owned existence refusal');return exists(p);};await rejected(f.run);assert(f.calls.installer===0,'Existence refusal authorized installer');
  });
  await check('deployment-config: manifest future metadata type runtime binding and duplicate refuse',async()=>{
    for(const kind of ['payload-future','runtime-future','wrong-runtime','wrong-files','duplicate','missing-runtime-path','path-escape']){const f=fixture();if(kind==='payload-future')f.payloadDoc.schemaVersion=3;if(kind==='runtime-future')f.runtimeDoc.schemaVersion=2;if(kind==='wrong-runtime')f.runtimeDoc.runtimeId='OTHER';if(kind==='wrong-files')f.payloadDoc.files=[{path:'x',sha256:42}];if(kind==='missing-runtime-path')delete f.payloadDoc.runtimeManifest;if(kind==='path-escape')f.payloadDoc.runtimeManifest='..\\..\\other\\HandheldCompanion.runtime.json';writeFileSync(f.payloadPath,JSON.stringify(f.payloadDoc));writeFileSync(f.runtimePath,JSON.stringify(f.runtimeDoc));if(kind==='duplicate')writeFileSync(f.payloadPath,'{"runtimeId":"spoof",'+JSON.stringify(f.payloadDoc).slice(1));f.writeRecord();await rejected(f.run);assert(f.calls.installer===0,'Invalid identity granted repair authority: '+kind);}
  });
  await check('deployment-config: confirmed absence and legal generation mismatch initialize once and reread',async()=>{
    const f=fixture();unlinkSync(f.recordPath);assert(await f.run()==='initialized','Missing record did not initialize');assert(f.calls.installer===1,'Missing did not initialize exactly once');assert(await f.run()==='record-hit','Committed record did not reread');f.writeRecord({runtimeId:'OLD'});assert(await f.run()==='initialized','Stale legal record did not initialize');assert(f.calls.installer===2,'Mismatch did not run once');
  });
  await check('deployment-config: writer rejection and unconfirmed result never report deployed and explicit retry recovers',async()=>{
    const f=fixture();unlinkSync(f.recordPath);f.io.runInstaller=async()=>{f.calls.installer++;throw Error('owned replacement refusal');};await rejected(f.run);assert(!existsSync(f.recordPath),'Failed writer faked record');f.io.runInstaller=async()=>{f.calls.installer++;};await rejected(f.run);f.io.runInstaller=async()=>{f.calls.installer++;f.writeRecord();};assert(await f.run()==='initialized','Writer retry did not recover');assert(f.calls.installer===3,'Unexpected automatic retry');
  });
  await check('deployment-config: concurrent explicit resolve shares one writer and late identity change refuses admission',async()=>{
    const f=fixture();unlinkSync(f.recordPath);let release!:()=>void;f.io.runInstaller=async()=>{f.calls.installer++;await new Promise<void>(r=>release=r);f.writeRecord();};const a=f.run(),b=f.run();for(let n=0;n<120;n++)await Promise.resolve();assert(f.calls.installer===1,'Concurrent initializer started duplicate writers');release();assert((await Promise.all([a,b])).every(x=>x==='initialized'),'Shared result failed');
    const g=fixture();unlinkSync(g.recordPath);g.io.runInstaller=async()=>{g.calls.installer++;g.writeRecord();g.payloadDoc.unknown='concurrent';writeFileSync(g.payloadPath,JSON.stringify(g.payloadDoc));};await rejected(g.run);assert(g.calls.installer===1,'Identity drift retried automatically');
  });
  await check('deployment-config: changed record during identity read is rechecked before granting writer',async()=>{
    const f=fixture();f.writeRecord({runtimeId:'OLD'});const raw=JSON.stringify(f.record({schemaVersion:2})),read=f.io.readTextFile;let reads=0;f.io.readTextFile=async(p,max)=>{const text=await read(p,max);if(p.endsWith('deployment.json')&&++reads===1)writeFileSync(f.recordPath,raw);return text;};await rejected(f.run);assert(f.calls.installer===0,'Late future replacement overwritten');assert(readFileSync(f.recordPath,'utf8')===raw,'Replacement lost');
  });

  await check('deployment-config: supplement original A record-hit absence mismatch unconfirmed regression',async()=>{
    await originalDeploymentRecordCases(output);
  });
  await check('deployment-config: supplement parser escaped duplicates BOM UTF and depth16 depth17 boundaries',async()=>{
    const f=fixture();
    for(const shape of ['array','object'])for(const depth of [16,17]){let nested:any='终点😀';for(let n=0;n<depth;n++)nested=shape==='array'?[nested]:{next:nested};const raw='\uFEFF'+JSON.stringify(f.record({unknown:nested}));writeFileSync(f.recordPath,raw);if(depth===16)assert(await f.run()==='record-hit','Legal depth16 rejected');else await rejected(f.run);assert(readFileSync(f.recordPath,'utf8')===raw,'Depth original changed');}
    for(const raw of ['{"resul\\u0074":"failed",'+JSON.stringify(f.record()).slice(1),JSON.stringify(f.record({unknown:'界'.repeat(22000)}))]){writeFileSync(f.recordPath,raw);await rejected(f.run);assert(readFileSync(f.recordPath,'utf8')===raw,'Duplicate/byte-limit original changed');}
    writeFileSync(f.recordPath,Buffer.concat([Buffer.from('{"unknown":"'),Buffer.from([0xc3,0x28]),Buffer.from('",'+JSON.stringify(f.record()).slice(1))]));await rejected(f.run);assert(f.calls.installer===0,'Parser/UTF faults initialized');f.writeRecord();assert(await f.run()==='record-hit','Repaired parser input did not recover');
  });
  await check('deployment-config: supplement fast hit refuses manifest replacement during record observation',async()=>{
    const f=fixture(),read=f.io.readTextFile;let changed=false;f.io.readTextFile=async(p,max)=>{const raw=await read(p,max);if(!changed&&p.endsWith('deployment.json')){changed=true;f.payloadDoc.unknown={replacement:true};writeFileSync(f.payloadPath,JSON.stringify(f.payloadDoc));}return raw;};await rejected(f.run);assert(f.calls.installer===0,'Observed replacement silently repaired');assert(JSON.parse(readFileSync(f.payloadPath,'utf8')).unknown.replacement===true,'New identity overwritten');f.io.readTextFile=read;f.writeRecord();assert(await f.run()==='record-hit','Explicit coherent identity retry did not recover');
  });
  await check('deployment-config: supplement deadlines detach bad reads and keep unsettled installer single flight',async()=>{
    const nativeTimer=globalThis.setTimeout,requested:number[]=[];
    globalThis.setTimeout=((fn:any,ms?:number,...args:any[])=>{if(ms===5000||ms===60000){requested.push(ms);return nativeTimer(fn,0,...args);}return nativeTimer(fn,ms,...args);}) as typeof setTimeout;
    try {
      const readFault=fixture(),read=readFault.io.readTextFile;readFault.io.readTextFile=async(p,max)=>p.endsWith('deployment.json')?new Promise<string>(()=>{}):read(p,max);await rejected(readFault.run);assert(readFault.calls.installer===0,'Timed out read initialized');readFault.io.readTextFile=read;assert(await readFault.run()==='record-hit','Timeout read explicit retry failed');
      const f=fixture();unlinkSync(f.recordPath);let release!:()=>void;f.io.runInstaller=async()=>{f.calls.installer++;await new Promise<void>(r=>release=r);f.writeRecord();};await rejected(f.run);await rejected(f.run);assert(f.calls.installer===1,'Unsettled timeout started a second writer');release();for(let n=0;n<80;n++)await Promise.resolve();assert(await f.run()==='record-hit','Settled writer could not be explicitly confirmed');assert(requested.includes(5000)&&requested.includes(60000),'Original deadline classes were not exercised');
    } finally {globalThis.setTimeout=nativeTimer;}
  });
  await check('deployment-config: supplement unknown existence and readonly UI defaults never grant deployment',async()=>{
    const f=fixture(),before=readFileSync(f.recordPath,'utf8'),exists=f.io.exists;
    for(const bad of [null,undefined,'false',1]){f.io.exists=async()=>bad as any;await rejected(f.run);assert(f.calls.installer===0,'Unknown existence became missing');assert(readFileSync(f.recordPath,'utf8')===before,'Read fault changed record');}
    f.io.exists=exists;assert(await f.run()==='record-hit','Existence fault retry failed');
    const missingConfig=resolveFanHostConfig('R:\\isolated-no-host\\PowerControl');assert(missingConfig.sessionToken===''&&missingConfig.confirmationToken==='','Default UI config forged credentials');assert(f.calls.hardware===0,'Config inspection touched hardware');
  });

  const record={ok:cases.every(x=>x.ok),passed:cases.filter(x=>x.ok).length,failed:cases.filter(x=>!x.ok).length,cases,skipped,selected:'deployment-config',inputs,sourceDrift:pins().filter((x,i)=>x.sha256!==inputs[i].sha256),node:{path:process.execPath,sha256:createHash('sha256').update(readFileSync(process.execPath)).digest('hex'),version:process.version},elapsedMs:performance.now()-started,assertions:lifecycleAssertions,hardwareCalls:0,realInstallerCalls:0,scope:'Actual deployment TS; original deployment consumer selected alone; real files under owned Evidence; installer is a fake callback, never actual PS/Host/HC/device/control'};
  writeFileSync(join(output,'RESULT.json'),JSON.stringify(record,null,2));console.log(JSON.stringify(record,null,2));if(!record.ok||record.sourceDrift.length)process.exitCode=1;
}

/** Actual NativeLauncher + native IPC; this selection never enters the broad lifecycle main. */
async function authConfigOnly(): Promise<void> {
  const arg = (name: string) => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1]; };
  const output = arg('--auth-config');
  assert(output && /^(?:[a-z]:[\\/]|\\\\)/i.test(output), 'Auth config requires a new owned absolute Evidence directory');
  assert(!existsSync(output), 'Preserve prior auth output'); mkdirSync(output, { recursive: true });
  const started = performance.now(), root = resolvePath('.'), filter = arg('--case-filter') ?? '';
  const privateSource = arg('--auth-source'), actualSource = privateSource ?? resolvePath('src/bridge/fanHost.ts');
  const source = readFileSync(actualSource, 'utf8');
  const esbuild = createRequire(resolvePath('package.json'))('esbuild');
  let injected = 0;
  const built = await esbuild.build({stdin:{contents:"export {NativeFanHostLauncher,resolveFanHostConfig,authTokenForSelfTest} from './src/bridge/fanHost';export {setLogSink} from './src/bridge/ipc';",resolveDir:root,sourcefile:'fan-auth-inert-entry.ts'},bundle:true,write:false,metafile:true,format:'iife',globalName:'FanAuth',platform:'browser',target:'es2022',define:{'import.meta.env':'{}'},plugins:[{name:'auth-actual-bridge',setup(b: any){b.onLoad({filter:/[\\/]src[\\/]bridge[\\/]fanHost\.ts$/},(a: any)=>{injected++;return {contents:source+'\nexport const authTokenForSelfTest={createSessionToken,isSessionToken};\n',loader:'ts',resolveDir:join(root,'src/bridge')};});}}]});
  assert(injected === 1, 'Auth selection must bundle exactly one actual launcher');
  const sourceNames = [...new Set([...Object.keys(built.metafile.inputs).filter(p=>!p.startsWith('<')&&!p.endsWith('fan-auth-inert-entry.ts')).map(p=>resolvePath(p)),resolvePath('tools/fan_host_lifecycle_selftest.ts'),actualSource])];
  const pins = () => sourceNames.map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}));
  const inputs = pins(), cases: any[] = [], skipped: string[] = [];
  const redact = (value: unknown) => String(value).replace(/[0-9a-f]{64}/gi,'[synthetic-credential-redacted]');
  const check = async (name: string, work: () => Promise<void>) => { if(filter && !name.includes(filter)){skipped.push(name);return;}try{await work();cases.push({name,ok:true});}catch(e){cases.push({name,ok:false,error:redact(e instanceof Error?e.message:e)});} };
  const tokenA = createHash('sha256').update('owned fixture A').digest('hex');
  const tokenB = createHash('sha256').update('owned fixture B').digest('hex');
  const EXE='R:\\fan-auth-owned\\PowerControl\\fan-host\\YeManFanHost.exe', STATE='R:\\fan-auth-owned\\FANSTATE', APPDATA='R:\\fan-auth-owned\\APPDATA';
  const parent={valid:true,pid:19,path:'R:\\fan-auth-owned\\YeManCC.exe',processCreated:'133001111111111110'};
  const manifest=EXE.replace(/\.exe$/i,'.payload.json'), assemblySha='a'.repeat(64);
  const STABLE=STATE+'\\YeManFanHost.session', LEGACY=APPDATA+'\\fan-host\\YeManFanHost.session', PID=246801;
  const metrics={physicalCommands:0,fixtures:0,syntheticLaunches:0,syntheticHttp:0};
  function fixture(options: any = {}) {
    metrics.fixtures++; let now=0,sequence=0,listener: any, reads=0, writes=0, launches=0, deployments=0;
    const timers=new Map<number,{at:number;fn:()=>void}>(),files=new Map<string,string>(),calls: any[]=[],logs: string[]=[];
    const control: any={resident:options.resident??false,remoteToken:options.remoteToken??tokenA,denied:new Set<string>(),existsDenied:new Set<string>(),drop:false,write:'ok',readReceipt:undefined,held:[]};
    if(options.stable!==null)files.set(STABLE,options.stable??tokenA); if(options.legacy!==undefined)files.set(LEGACY,options.legacy);
    const timer=(fn:()=>void,ms:number)=>{const id=++sequence;timers.set(id,{fn,at:now+Math.max(0,Number(ms))});return id;};
    const clear=(id:number)=>{timers.delete(id);};
    const win:any=new EventTarget();win.setTimeout=timer;win.clearTimeout=clear;
    const reply=(m:any,result?:unknown,error?:string)=>listener?.({data:error?{id:m.id,error}:{id:m.id,result}});
    const respond=(m:any)=>{
      const {cmd,args={}}=m; const route=cmd==='http.request'?new URL(args.url).pathname:undefined;
      // Never retain raw IPC arguments: writes, headers and --confirm contain credentials.
      calls.push({cmd,path:args.path,route,at:now}); let result:any;
      if(cmd==='app.aiFanMockSession')result={schemaVersion:1,enabled:false};
      else if(cmd==='app.prepareFormalFanSession'&&args.token===undefined)result=STATE;
      else if(cmd==='app.dataDir')result=APPDATA;
      else if(cmd==='app.pid')result=19;
      else if(cmd==='app.fanActivity'||cmd==='app.fanLifecycleEvidence')result=null;
      else if(cmd==='fs.exists'){
        if(control.existsDenied.has(args.path)){reply(m,undefined,'owned-existence-denied');return;}
        if(control.unknownExists===args.path)result=null;else result=args.path===EXE||args.path===manifest||files.has(args.path);
      }
      else if(cmd==='fs.mkdir')result=true;
      else if(cmd==='fs.readTextRange'){
        if(args.path===manifest){const content=JSON.stringify({files:[{path:'YeManFanHost.dll',sha256:assemblySha}]});reply(m,{content,offset:0,size:Buffer.byteLength(content)});return;}
        reads++;
        if(control.denied.has(args.path)){reply(m,undefined,'owned-read-denied');return;}
        if(!files.has(args.path)){reply(m,undefined,'Cannot open: '+args.path);return;}
        const raw=files.get(args.path)!; result=control.readReceipt??{content:Buffer.from(raw).subarray(0,args.maxBytes).toString('utf8'),offset:0,size:Buffer.byteLength(raw)};
        if(control.drop&&args.path===STABLE){control.held.push({m,result});return;}
      }
      else if(cmd==='app.prepareFormalFanSession'){
        writes++;
        if(control.beforeWrite)control.beforeWrite();
        if(files.has(STABLE)){reply(m,undefined,'FAN_SESSION_TOKEN_ALREADY_EXISTS');return;}
        if(control.write==='reject'){reply(m,undefined,'owned-replace-denied');return;}
        if(control.write==='false'){reply(m,false);return;}
        if(control.write==='lost'){return;}
        const content=control.write==='case'?String(args.token).toUpperCase():control.write==='replace'?tokenB:args.token;
        files.set(STABLE,content);if(control.denyReadback)control.denied.add(STABLE);result=STATE;
      }
      else if(cmd==='proc.findExact')result={found:control.resident,pid:control.resident?PID:0};
      else if(cmd==='shell.run'){
        assert(args.program==='netstat.exe','Auth fixture refused non-netstat program');
        result={exitCode:0,stdout:control.resident?' TCP 127.0.0.1:8765 0.0.0.0:0 LISTENING '+PID:'',stderr:''};
      }
      else if(cmd==='process.identity')result=args.pid===parent.pid?parent:{valid:control.resident,pid:PID,path:control.foreign?'R:\\fan-auth-owned\\Other.exe':EXE,processCreated:'133001111111111111'};
      else if(cmd==='http.request'){
        metrics.syntheticHttp++;
        assert(route==='/api/state'||route==='/health','Auth fixture refused mutating HTTP');
        if(!control.resident){reply(m,undefined,'owned-listener-absent');return;}
        const accepted=args.headers?.['X-YeMan-Fan-Session']===control.remoteToken;
        result={status:control.httpStatus??(accepted?200:401),body:route==='/api/state'?JSON.stringify({state:{state:'Ready'}}):JSON.stringify({host:'YeManFanHost',protocolVersion:2,sharedPowerBusiness:{profile:'native-f5-deadline-v1',hostPid:PID,hostPath:EXE,hostProcessCreated:'133001111111111111',hostAssemblySha256:assemblySha,hostAssemblyMvid:'00112233-4455-6677-8899-aabbccddeeff',parentPid:parent.pid,parentPath:parent.path,parentProcessCreated:parent.processCreated}}),headers:''};
      }
      else if(cmd==='shell.hidden'){
        assert(args.program===EXE,'Auth fixture refused non-fixture launch');
        assert(!args.args.includes('--allow-hardware-writes')&&!args.args.includes('--authorization')&&!args.args.includes('--confirm'),'Unknown fixture auth authorized hardware');
        assert(typeof files.get(STABLE)==='string'&&files.get(STABLE)!.trim()===config.sessionToken,'Launch did not use exact persisted credential');
        launches++;metrics.syntheticLaunches++;control.resident=true;control.remoteToken=files.get(STABLE)!.trim();result={ok:true,pid:PID};
      }
      else {metrics.physicalCommands++;reply(m,undefined,'forbidden-native-command');return;}
      reply(m,result);
    };
    win.chrome={webview:{postMessage:respond,addEventListener:(_type:string,fn:any)=>{listener=fn;}}};
    const context=vm.createContext({window:win,document:Object.assign(new EventTarget(),{hidden:false,visibilityState:'visible',createElement:()=>({style:{},content:{}}),querySelector:()=>null}),console:{log:()=>{},warn:()=>{},error:()=>{},debug:()=>{}},Event,EventTarget,CustomEvent:class extends Event{detail:unknown;constructor(type:string,init:any){super(type);this.detail=init?.detail;}},setTimeout:timer,clearTimeout:clear,setInterval:timer,clearInterval:clear,TextEncoder,TextDecoder,URL,crypto:webcrypto,performance:{now:()=>now},structuredClone,queueMicrotask});
    vm.runInContext(built.outputFiles[0].text,context,{timeout:5000});const api=(context as any).FanAuth;
    api.setLogSink((e:any)=>logs.push(redact(JSON.stringify(e))));
    const launcher=new api.NativeFanHostLauncher(),config=api.resolveFanHostConfig('R:\\fan-auth-owned\\PowerControl');config.hostExecutable=EXE;config.hostDirectory='R:\\fan-auth-owned\\PowerControl\\fan-host';config.allowHardwareWrites=false;
    launcher.ensureFanHostDeployment=async()=>{deployments++;}; // sibling payload boundary only; real auth chain stays intact.
    const observe=(promise:Promise<any>)=>{const s:any={status:'pending'};void promise.then(value=>{s.status='fulfilled';s.value=value;},e=>{s.status='rejected';s.error=redact(e instanceof Error?e.message:e);});return s;};
    const flush=async()=>{for(let i=0;i<40;i++)await Promise.resolve();await new Promise<void>(setImmediate);};
    const settle=async(s:any)=>{for(let i=0;i<1000&&s.status==='pending';i++){await flush();if(s.status!=='pending')break;const next=[...timers.entries()].sort((a,b)=>a[1].at-b[1].at)[0];if(next){assert(next[1].at<=40000,'Auth episode exceeded bounded virtual budget');now=next[1].at;timers.delete(next[0]);next[1].fn();}}assert(s.status!=='pending','Auth read did not settle');return s;};
    return {api,launcher,config,files,control,calls,logs,timers,observe,flush,settle,launch:()=>settle(observe(launcher.start(config))),counts:()=>({reads,writes,launches,deployments,virtualMs:now}),release:()=>{control.drop=false;for(const h of control.held.splice(0))reply(h.m,h.result);}};
  }
  const blocked=(f:ReturnType<typeof fixture>,result:any)=>{assert(result.status==='rejected','Unknown credential was accepted');assert(f.counts().writes===0&&f.counts().launches===0,'Fault rewrote original or launched Host');assert(f.timers.size===0,'Fault left retry polling');};
  await check('auth-config: token format and safe config defaults do not authorize hardware',async()=>{
    const f=fixture();assert(!f.config.sessionToken&&!f.config.confirmationToken&&!f.config.allowHardwareWrites,'Default config forged auth');
    const generated=new Set<string>();for(let i=0;i<4;i++){const v=f.api.authTokenForSelfTest.createSessionToken();assert(f.api.authTokenForSelfTest.isSessionToken(v)&&v.length===64,'Generator produced malformed credential');generated.add(v);}assert(generated.size===4,'Generator repeated credential');
    for(const bad of [undefined,null,1,{},[],true,'','x'.repeat(64),'a'.repeat(63),'a'.repeat(65)])assert(!f.api.authTokenForSelfTest.isSessionToken(bad),'Malformed token accepted');
  });
  await check('auth-config: valid stable uppercase BOM whitespace adopts exact resident without write',async()=>{
    for(const value of [tokenA,tokenA.toUpperCase(),'\uFEFF'+tokenA+'\r\n']){const f=fixture({stable:value,resident:true,remoteToken:value.trim()});const r=await f.launch();assert(r.status==='fulfilled'&&r.value.adopted===true,'Valid stable credential did not adopt');assert(f.config.sessionToken===value.trim()&&f.config.confirmationToken===value.trim(),'Valid persisted case changed');assert(f.counts().writes===0&&f.counts().deployments===0&&f.counts().launches===0,'Adoption mutated payload or credential');}
  });
  await check('auth-config: denied stable read never becomes missing and explicit retry recovers',async()=>{
    const f=fixture({legacy:tokenB});f.control.denied.add(STABLE);blocked(f,await f.launch());assert(f.files.get(STABLE)===tokenA,'Denied original changed');f.control.denied.clear();const r=await f.launch();assert(r.status==='fulfilled','Read denial did not recover on explicit retry');assert(f.config.sessionToken===tokenA,'Retry used legacy instead of current stable');
  });
  await check('auth-config: malformed empty UTF future-shaped and oversize sidecars remain preserved',async()=>{
    for(const raw of ['', ' ', 'a'.repeat(63),'a'.repeat(65),'z'.repeat(64),'[]','{"schemaVersion":999,"token":"future"}','\u0000'+tokenA,'\ufffd'+tokenA,tokenA+'\u200b','a'.repeat(4097)]){const f=fixture({stable:raw,legacy:tokenB});blocked(f,await f.launch());assert(f.files.get(STABLE)===raw,'Malformed original overwritten');}
    for(const receipt of [{content:1,offset:0,size:1},{content:tokenA,offset:1,size:64},{content:tokenA,offset:0,size:63}]){const f=fixture();f.control.readReceipt=receipt;blocked(f,await f.launch());}
  });
  await check('auth-config: unknown existence and denied legacy read never mint permission',async()=>{
    const f=fixture();f.control.existsDenied.add(STABLE);blocked(f,await f.launch());
    const u=fixture();u.control.unknownExists=STABLE;blocked(u,await u.launch());
    const legacy=fixture({stable:null,legacy:tokenA});legacy.control.denied.add(LEGACY);blocked(legacy,await legacy.launch());legacy.control.denied.clear();assert((await legacy.launch()).status==='fulfilled','Legacy denial failed explicit retry');
  });
  await check('auth-config: confirmed absence initializes once and subsequent read adopts same credential',async()=>{
    const f=fixture({stable:null});const r=await f.launch();assert(r.status==='fulfilled'&&!r.value.adopted,'Absent sidecar did not initialize');assert(f.counts().writes===1&&f.counts().launches===1,'Absent sidecar initialization replayed');assert(f.api.authTokenForSelfTest.isSessionToken(f.files.get(STABLE)),'Initialized sidecar invalid');const before=f.files.get(STABLE);assert((await f.launch()).value?.adopted===true,'Second explicit read did not adopt');assert(f.files.get(STABLE)===before&&f.counts().writes===1,'Second read rotated credential');
  });
  await check('auth-config: legacy migration requires exact readback before resident adoption',async()=>{
    const f=fixture({stable:null,legacy:tokenA,resident:true});const r=await f.launch();assert(r.status==='fulfilled'&&r.value.adopted===true,'Valid legacy migration failed');assert(f.counts().writes===1&&f.files.get(LEGACY)===tokenA&&f.files.get(STABLE)===tokenA,'Legacy original or migration changed');assert(f.counts().reads>=2,'Legacy adopted before stable readback');
    for(const mode of ['false','reject','case','replace']){const bad=fixture({stable:null,legacy:tokenA,resident:true});bad.control.write=mode;const no=await bad.launch();assert(no.status==='rejected','Unconfirmed legacy migration adopted resident');assert(bad.counts().launches===0&&!bad.config.confirmationToken,'Failed migration published authorization');assert(bad.files.get(LEGACY)===tokenA,'Failed migration lost legacy original');}
  });
  await check('auth-config: failed write explicit retry does not retain uncommitted cache',async()=>{
    const f=fixture({stable:null});f.control.write='false';assert((await f.launch()).status==='rejected','Atomic false reported success');assert(!f.config.sessionToken&&!f.config.confirmationToken,'Failed write retained uncommitted credential');assert(f.counts().launches===0,'Failed write launched');f.control.write='ok';assert((await f.launch()).status==='fulfilled','Explicit retry could not save');assert(f.counts().writes===2&&f.counts().launches===1,'Write retry looped');
  });
  await check('auth-config: same config retry rereads replaced sidecar and exact case is required',async()=>{
    const f=fixture({resident:true});assert((await f.launch()).status==='fulfilled','Initial fixture adoption failed');f.files.set(STABLE,tokenB);f.control.remoteToken=tokenB;assert((await f.launch()).status==='fulfilled','Cached config skipped corrected sidecar');assert(f.config.sessionToken===tokenB&&f.counts().writes===0,'Retry retained stale credential');
    for(const mode of ['case','replace']){const bad=fixture({stable:null});bad.control.write=mode;const r=await bad.launch();assert(r.status==='rejected','Mismatched readback was accepted');assert(bad.counts().launches===0,'Mismatched readback launched');}
  });
  await check('auth-config: bounded timeout ignores late old reply then explicit reread recovers',async()=>{
    const f=fixture();f.control.drop=true;const first=await f.launch();assert(first.status==='rejected'&&f.counts().virtualMs<=5000,'Read timeout did not settle once');assert(f.counts().writes===0&&f.counts().launches===0,'Timed out read became missing');f.files.set(STABLE,tokenB);f.release();await f.flush();assert(!f.config.sessionToken&&!f.config.confirmationToken,'Late old read published auth');const r=await f.launch();assert(r.status==='fulfilled'&&f.config.sessionToken===tokenB,'Post-timeout explicit reread failed');assert(f.timers.size===0,'Timeout left polling');
  });
  await check('auth-config: resident 401 403 or foreign owner never rewrites credentials or grants control',async()=>{
    for(const patch of [{remoteToken:tokenB},{httpStatus:403},{foreign:true}]){const f=fixture({resident:true});Object.assign(f.control,patch);const r=await f.launch();assert(r.status==='rejected','Unknown owner/auth accepted');assert(f.counts().writes===0&&f.counts().launches===0&&f.counts().deployments===0,'Auth refusal mutated or started owner');assert(!f.config.confirmationToken,'Refusal published confirmation');}
  });
  await check('auth-config: lost write acknowledgement remains bounded and explicit retry reads current disk',async()=>{
    const f=fixture({stable:null});f.control.write='lost';const r=await f.launch();assert(r.status==='rejected'&&f.counts().virtualMs===5000,'Lost write did not settle at one deadline');assert(f.counts().launches===0&&!f.config.sessionToken&&!f.config.confirmationToken,'Unconfirmed write published auth');assert(f.counts().writes===1&&f.timers.size===0,'Lost write retried automatically');f.control.write='ok';assert((await f.launch()).status==='fulfilled','Lost write failed explicit recovery');
  });
  await check('auth-config: concurrent new sidecar is preserved by observed-absence write guard',async()=>{
    const f=fixture({stable:null});f.control.beforeWrite=()=>{f.files.set(STABLE,tokenB);f.control.beforeWrite=null;};const r=await f.launch();assert(r.status==='rejected','Stale absence overwrote concurrent credential');assert(f.files.get(STABLE)===tokenB&&f.counts().launches===0,'Concurrent original lost or launched');assert(!f.config.sessionToken&&!f.config.confirmationToken,'Concurrent writer failure published auth');assert((await f.launch()).status==='fulfilled'&&f.config.sessionToken===tokenB,'Concurrent replacement failed explicit reread');
  });
  await check('auth-config: committed migration with unreadable readback stays unconfirmed then recovers',async()=>{
    const f=fixture({stable:null,legacy:tokenA,resident:true});f.control.denyReadback=true;assert((await f.launch()).status==='rejected','Unreadable migration readback adopted');assert(!f.config.sessionToken&&!f.config.confirmationToken&&f.counts().launches===0,'Unreadable readback published auth');assert(f.files.get(LEGACY)===tokenA&&f.files.get(STABLE)===tokenA,'Committed original lost');f.control.denyReadback=false;f.control.denied.clear();assert((await f.launch()).value?.adopted===true,'Readback fault failed explicit retry');assert(f.counts().writes===1,'Retry replayed committed migration');
  });
  const sourceDrift=pins().filter((p,i)=>p.sha256!==inputs[i].sha256);
  const record={atUtc:new Date().toISOString(),ok:cases.every(c=>c.ok)&&sourceDrift.length===0,selected:'auth-config',passed:cases.filter(c=>c.ok).length,failed:cases.filter(c=>!c.ok).length,cases,skipped,inputs,sourceDrift,privateSource:privateSource??null,node:{path:process.execPath,version:process.version,sha256:createHash('sha256').update(readFileSync(process.execPath)).digest('hex')},esbuild:{version:esbuild.version},elapsedMs:performance.now()-started,assertions:lifecycleAssertions,metrics,credentialPolicy:'Only own synthetic values in VM memory; raw IPC arguments never recorded; no credential values in output',scope:'Actual NativeFanHostLauncher, actual API/native IPC with in-memory sidecars and virtual clock. Sibling deployment replaced with recording-only callback. No Host/HC/real IO/HTTP/process/device/registry/service/install.'};
  writeFileSync(join(output,'RESULT.json'),JSON.stringify(record,null,2));console.log(JSON.stringify({ok:record.ok,passed:record.passed,failed:record.failed,assertions:record.assertions,elapsedMs:record.elapsedMs,failures:cases.filter(c=>!c.ok)}));if(!record.ok)process.exitCode=1;
}

/** Selected actual deployment PS producer: no top-level installer/HC/ACL/CIM entry. */
async function deploymentWriterOnly(): Promise<void> {
  const at=process.argv.indexOf('--deployment-writer'),output=process.argv[at+1];
  assert(output&&/^(?:[a-z]:[\\/]|\\\\)/i.test(output)&&!existsSync(output),'Writer requires a new owned absolute Evidence directory');mkdirSync(output,{recursive:true});
  const sourceAt=process.argv.indexOf('--writer-source'),source=sourceAt<0?resolvePath('PowerControl/fan-host/install-fan-host-payload.ps1'):resolvePath(process.argv[sourceAt+1]);
  const sourcePin={path:source,sha256:createHash('sha256').update(readFileSync(source)).digest('hex')};
  const filterAt=process.argv.indexOf('--writer-case-filter'),filter=filterAt<0?'':process.argv[filterAt+1];
  const worker=join(output,'selected-producer.ps1');
  const script=String.raw`param([string]$Source,[string]$Root,[string]$Filter)
$ErrorActionPreference='Stop'
if ((Test-Path -LiteralPath $Root)) { throw 'Use new owned root' }
New-Item -ItemType Directory -Path $Root | Out-Null
$tokens=$null; $parseErrors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($Source,[ref]$tokens,[ref]$parseErrors)
if ($parseErrors.Count -ne 0) { throw 'Source AST parse failed' }
foreach($name in @('Get-FullPath','Get-Sha256')) {
  $f=$ast.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true)
  if($f.Count -ne 1) { throw 'Actual helper missing/ambiguous' }
  . ([ScriptBlock]::Create($f[0].Extent.Text))
}
$nodes=$ast.FindAll({param($n) $n -is [Management.Automation.Language.IfStatementAst] -and $n.Extent.Text.StartsWith('if (-not $SkipStateDirectory)')},$true)
if($nodes.Count -ne 1) { throw 'Actual producer block missing/ambiguous' }
$producer=$nodes[0].Extent.Text
foreach($name in @('Initialize-FanDeploymentRecordStore','Get-FanDeploymentRecordSnapshot','Write-FanDeploymentRecord')) {
  $f=$ast.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true)
  if($f.Count -gt 1){throw 'Ambiguous persistence helper'}
  if($f.Count -eq 1){$body=$f[0].Extent.Text
    if($name -eq 'Initialize-FanDeploymentRecordStore'){
      $body=$body.Replace('if(expected.Bytes==null)File.Move(stagePath,path);else File.Replace(stagePath,path,null,true);','if(File.Exists(path+".owned-commit-fault"))throw new IOException("OWNED_COMMIT_REFUSED");if(expected.Bytes==null)File.Move(stagePath,path);else File.Replace(stagePath,path,null,true);')
    }
    if($Filter -eq 'supplement readback' -and $name -eq 'Initialize-FanDeploymentRecordStore'){
      $body=$body.Replace('// Confirm the committed bytes before a producer can acknowledge success.','File.WriteAllText(path,"{}"); // owned readback fault seam')
    }
    . ([ScriptBlock]::Create($body))
  }
}
$checkpoint=$ast.FindAll({param($n) $n -is [Management.Automation.Language.IfStatementAst] -and $n.Extent.Text.StartsWith('if ($SkipStateDirectory -eq $false)')},$true)
function Invoke-OwnedProducer([string]$CaseRoot,[string]$Code,[ScriptBlock]$BeforeCommit) {
  $StateDirectory=Join-Path $CaseRoot 'state'
  $payloadFull=Join-Path $CaseRoot 'payload';$runtimeFull=Join-Path $CaseRoot 'runtime'
  New-Item -ItemType Directory -Force -Path $payloadFull,$runtimeFull,$StateDirectory | Out-Null
  $manifestPath=Join-Path $payloadFull 'YeManFanHost.payload.json'
  $runtimeManifestPath=Join-Path $runtimeFull 'HandheldCompanion.runtime.json'
  [IO.File]::WriteAllText($manifestPath,(@{schemaVersion=2;runtimeManifest='..\runtime\HandheldCompanion.runtime.json';runtimeId='owned-runtime-v1';files=@(@{path='owned.bin';sha256=('a'*64)})}|ConvertTo-Json -Depth 6))
  [IO.File]::WriteAllText($runtimeManifestPath,(@{schemaVersion=1;runtimeId='owned-runtime-v1';files=@(@{path='owned-runtime.bin';sha256=('b'*64)})}|ConvertTo-Json -Depth 6))
  $manifest=@{files=@(@{path='owned.bin'})};$runtimeManifest=@{files=@(@{path='owned-runtime.bin'})};$manifestRuntimeId='owned-runtime-v1';$SkipStateDirectory=$false
  if($checkpoint.Count -gt 1){throw 'Ambiguous snapshot checkpoint'}
  if($checkpoint.Count -eq 1){. ([ScriptBlock]::Create($checkpoint[0].Extent.Text))}
  if($BeforeCommit){& $BeforeCommit $StateDirectory}
  . ([ScriptBlock]::Create($Code)) | Out-Null
}
$results=New-Object Collections.Generic.List[object]
function Check([string]$Name,[ScriptBlock]$Work) {if($Filter -and -not $Name.Contains($Filter)){return};try{& $Work;$results.Add(@{name=$Name;ok=$true})}catch{$results.Add(@{name=$Name;ok=$false;error=$_.Exception.Message})}}
function Need([bool]$Yes,[string]$Message){if(-not $Yes){throw $Message}}
Check 'actual producer saves absent record with full identity then reads back' {
  $r=Join-Path $Root 'initial';Invoke-OwnedProducer $r $producer
  $p=Join-Path $r 'state/YeManFanHost.deployment.json';$o=[IO.File]::ReadAllText($p)|ConvertFrom-Json
  Need ($o.schemaVersion -eq 1 -and $o.validationRulesVersion -eq 1 -and $o.result -ceq 'ok') 'Bad schema/rules/result'
  Need ($o.runtimeId -ceq 'owned-runtime-v1' -and $o.payloadFileCount -eq 1 -and $o.runtimeFileCount -eq 1) 'Producer identity/count missing'
  Need ($o.payloadManifestSha256 -ceq (Get-Sha256 (Join-Path $r 'payload/YeManFanHost.payload.json'))) 'Producer payload SHA missing'
  Need ($o.runtimeManifestSha256 -ceq (Get-Sha256 (Join-Path $r 'runtime/HandheldCompanion.runtime.json'))) 'Producer runtime SHA missing'
}
Check 'commit refusal preserves exact prior original and explicit retry recovers' {
  $r=Join-Path $Root 'commit-fault';New-Item -ItemType Directory -Path (Join-Path $r 'state') -Force|Out-Null
  $p=Join-Path $r 'state/YeManFanHost.deployment.json';$prior='{"schemaVersion":1,"unknown":{"keep":true}}';[IO.File]::WriteAllText($p,$prior)
  $code=$producer.Replace('[IO.File]::Move($recordTemp, $recordPath)',"throw 'OWNED_COMMIT_REFUSED'").Replace('[IO.File]::Replace($recordTemp, $recordPath, $null, $true)',"throw 'OWNED_COMMIT_REFUSED'").Replace('[IO.File]::Replace($recordTemp, $recordPath, [NullString]::Value, $true)',"throw 'OWNED_COMMIT_REFUSED'")
  $helper=Get-Command Write-FanDeploymentRecord -CommandType Function -ErrorAction SilentlyContinue
  if($helper){[IO.File]::WriteAllText(($p+'.owned-commit-fault'),'owned');$code=$producer}
  Need ($code -cne $producer -or $helper) 'Missing exact atomic commit seam'
  $failed=$false;try{Invoke-OwnedProducer $r $code}catch{$failed=$true};Need $failed 'Commit fault reported success'
  Need ([IO.File]::Exists($p) -and [IO.File]::ReadAllText($p) -ceq $prior) 'Commit failure deleted/replaced original'
  if($helper){Remove-Item -LiteralPath ($p+'.owned-commit-fault')}
  Invoke-OwnedProducer $r $producer;Need (([IO.File]::ReadAllText($p)|ConvertFrom-Json).result -ceq 'ok') 'Explicit retry failed'
}
Check 'unrelated fixed staging file is preserved' {
  $r=Join-Path $Root 'stage';New-Item -ItemType Directory -Path (Join-Path $r 'state') -Force|Out-Null
  $temp=Join-Path $r 'state/YeManFanHost.deployment.json.tmp';[IO.File]::WriteAllText($temp,'owned-other-writer')
  Invoke-OwnedProducer $r $producer;Need ([IO.File]::Exists($temp) -and [IO.File]::ReadAllText($temp) -ceq 'owned-other-writer') 'Writer consumed/replaced another staging file'
}
Check 'real owned file sharing refusal retains original and release allows retry' {
  $r=Join-Path $Root 'sharing';New-Item -ItemType Directory -Path (Join-Path $r 'state') -Force|Out-Null
  $p=Join-Path $r 'state/YeManFanHost.deployment.json';$prior='{"schemaVersion":1,"owner":"owned"}';[IO.File]::WriteAllText($p,$prior)
  $hold=[IO.File]::Open($p,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
  try{$failed=$false;try{Invoke-OwnedProducer $r $producer}catch{$failed=$true};Need $failed 'Sharing refusal reported success';Need ([IO.File]::ReadAllText($p) -ceq $prior) 'Sharing refusal changed original'}finally{$hold.Dispose()}
  Invoke-OwnedProducer $r $producer;Need (([IO.File]::ReadAllText($p)|ConvertFrom-Json).result -ceq 'ok') 'Sharing release retry failed'
}
function Seed([string]$r,[byte[]]$raw){New-Item -ItemType Directory -Path (Join-Path $r 'state') -Force|Out-Null;[IO.File]::WriteAllBytes((Join-Path $r 'state/YeManFanHost.deployment.json'),$raw)}
function Bytes([string]$s){return ,((New-Object Text.UTF8Encoding($false)).GetBytes($s))}
function Legacy([string]$extra){return '{"schemaVersion":1,"validationRulesVersion":0,"payloadRoot":"C:\\owned-old\\payload","runtimeRoot":"C:\\owned-old\\runtime","payloadManifestSha256":"'+('a'*64)+'","runtimeManifestSha256":"'+('b'*64)+'","runtimeId":"owned-legacy","result":"failed"'+$extra+'}'}
function EqualBytes([byte[]]$a,[byte[]]$b){return [Convert]::ToBase64String($a) -ceq [Convert]::ToBase64String($b)}
function Rejected([ScriptBlock]$work){$failed=$false;try{& $work|Out-Null}catch{$failed=$true};Need $failed 'Unconfirmed operation reported success'}
function MainPath([string]$r){return Join-Path $r 'state/YeManFanHost.deployment.json'}
function ArchivePath([string]$p){return $p+'.corrupt.'+(Get-Sha256 $p)+'.json'}
Check 'supplement strict valid BOM legacy and raw unknown remain preserved' {
  $r=Join-Path $Root 'valid-unknown';$rawUnknown='{"big":1234567890123456789,"escaped":"\uD83D\uDE80","nested":[null,true,{"Keep":1,"keep":2}]}'
  Seed $r (Bytes ([char]0xFEFF+(Legacy (',"unknown":'+$rawUnknown+',"SchemaVersion":"case-sensitive-unknown"'))))
  Invoke-OwnedProducer $r $producer;$saved=[IO.File]::ReadAllText((MainPath $r))
  Need ($saved.Contains('"unknown":'+$rawUnknown)) 'Raw unknown JSON changed/lost'
  Need ($saved.Contains('"SchemaVersion":"case-sensitive-unknown"')) 'Case-distinct unknown key lost'
  Need ($saved.Contains('"schemaVersion":1') -and $saved.Contains('"validationRulesVersion":1') -and $saved.Contains('"result":"ok"')) 'Legacy record did not update'
  Need (@(Get-ChildItem -LiteralPath (Join-Path $r 'state') -Filter '*.corrupt.*.json').Count -eq 0) 'Valid legacy falsely archived'
  $deep=Join-Path $Root 'depth16';$nested=('['*15)+'0'+(']'*15);Seed $deep (Bytes (Legacy (',"unknown":'+$nested)))
  Invoke-OwnedProducer $deep $producer;Need ([IO.File]::ReadAllText((MainPath $deep)).Contains('"unknown":'+$nested)) 'Depth16 value not retained'
}
Check 'supplement malformed UTF duplicate type depth and empty originals archive exactly' {
  $raws=New-Object Collections.Generic.List[byte[]]
  foreach($text in @('', ' ', '{', '[]', 'null', 'true', '"text"', '{"schemaVersion":1,', '{"x":1,"\u0078":2}', '{"x":NaN}', '{"x":1e309}', '{"x":"\uD800"}', ('{"x":'+('['*16)+'0'+(']'*16)+'}'))){$raws.Add((Bytes $text))}
  $raws.Add([byte[]]@(0xc3,0x28));$raws.Add([byte[]]@(0xff,0xfe,0x7b,0x00))
  foreach($extra in @('"schemaVersion":"1"','"validationRulesVersion":null','"payloadRoot":[]','"runtimeRoot":false','"payloadManifestSha256":1','"runtimeManifestSha256":"bad"','"runtimeId":{}','"result":false','"payloadFileCount":0','"deployedAtUtc":1')){
    $base=Legacy ',"unknown":{"keep":true}'
    $key=($extra -split ':',2)[0].Trim('"');$pattern='"'+$key+'":(?:"[^"]*"|[0-9]+|false|true|null)'
    if($base -match $pattern){$base=[regex]::Replace($base,$pattern,$extra)}else{$base=$base.Substring(0,$base.Length-1)+','+$extra+'}'}
    $raws.Add((Bytes $base))
  }
  $i=0;foreach($raw in $raws){$r=Join-Path $Root ('bad-'+$i++);Seed $r $raw;$p=MainPath $r;$archive=ArchivePath $p;Invoke-OwnedProducer $r $producer
    Need ([IO.File]::Exists($archive)) 'Missing exact original archive'
    Need (EqualBytes ([IO.File]::ReadAllBytes($archive)) $raw) 'Archived bytes differ'
    Need (([IO.File]::ReadAllText($p)|ConvertFrom-Json).result -ceq 'ok') 'Corrupt record did not rebuild'
    if((New-Object Text.UTF8Encoding($false)).GetString($raw).Contains('"unknown":{"keep":true}')){Need ([IO.File]::ReadAllText($p).Contains('"unknown":{"keep":true}')) 'Typed-corrupt object lost unknown'}
  }
}
Check 'supplement future schema rules and escaped duplicate future stay untouched' {
  $i=0;foreach($raw in @('{"schemaVersion":2}','{"schemaVersion":1,"validationRulesVersion":2}','{"schemaVersion":999,"\u0073chemaVersion":1}','{"schemaVersion":2,"broken":')){
    $r=Join-Path $Root ('future-'+$i++);$bytes=Bytes $raw;Seed $r $bytes;$p=MainPath $r;Rejected {Invoke-OwnedProducer $r $producer}
    Need (EqualBytes ([IO.File]::ReadAllBytes($p)) $bytes) 'Future original changed'
    Need (@(Get-ChildItem -LiteralPath (Join-Path $r 'state') -Filter '*.corrupt.*.json').Count -eq 0) 'Future was archived as corrupt permission'
  }
}
Check 'supplement oversized and unreadable are not missing explicit repair retries' {
  $r=Join-Path $Root 'oversize';$bytes=Bytes (' '*65537);Seed $r $bytes;$p=MainPath $r;Rejected {Invoke-OwnedProducer $r $producer};Need (EqualBytes ([IO.File]::ReadAllBytes($p)) $bytes) 'Oversize overwritten'
  Seed $r (Bytes (Legacy ''));Invoke-OwnedProducer $r $producer;Need (([IO.File]::ReadAllText($p)|ConvertFrom-Json).result -ceq 'ok') 'Oversize repair retry failed'
  $r=Join-Path $Root 'read-denied';$bytes=Bytes (Legacy '');Seed $r $bytes;$p=MainPath $r;$hold=[IO.File]::Open($p,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None)
  try{Rejected {Invoke-OwnedProducer $r $producer}}finally{$hold.Dispose()};Need (EqualBytes ([IO.File]::ReadAllBytes($p)) $bytes) 'Unreadable original changed'
  Invoke-OwnedProducer $r $producer;Need (([IO.File]::ReadAllText($p)|ConvertFrom-Json).result -ceq 'ok') 'Read denial retry failed'
}
Check 'supplement archive refusal and mismatched archive preserve original then recover' {
  foreach($kind in @('directory','mismatch')){
    $r=Join-Path $Root ('archive-'+$kind);$bytes=Bytes '{';Seed $r $bytes;$p=MainPath $r;$archive=ArchivePath $p
    if($kind -eq 'directory'){New-Item -ItemType Directory -Path $archive|Out-Null}else{[IO.File]::WriteAllText($archive,'owned-other-original')}
    Rejected {Invoke-OwnedProducer $r $producer};Need (EqualBytes ([IO.File]::ReadAllBytes($p)) $bytes) 'Archive refusal changed source'
    Remove-Item -LiteralPath $archive -Force
    Invoke-OwnedProducer $r $producer;Need (EqualBytes ([IO.File]::ReadAllBytes($archive)) $bytes) 'Archive retry bytes differ'
    Need (([IO.File]::ReadAllText($p)|ConvertFrom-Json).result -ceq 'ok') 'Archive retry did not rebuild'
  }
}
Check 'supplement stale snapshot and lock contention cannot overwrite next owner' {
  $r=Join-Path $Root 'cas';Seed $r (Bytes (Legacy ''));$p=MainPath $r;$next='{"schemaVersion":999}'
  Rejected {Invoke-OwnedProducer $r $producer {param($state)[IO.File]::WriteAllText((Join-Path $state 'YeManFanHost.deployment.json'),'{"schemaVersion":999}')}}
  Need ([IO.File]::ReadAllText($p) -ceq $next) 'Stale snapshot overwrote next owner'
  Seed $r (Bytes (Legacy ''));$prior=[IO.File]::ReadAllBytes($p);$hold=[IO.File]::Open(($p+'.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
  try{Rejected {Invoke-OwnedProducer $r $producer}}finally{$hold.Dispose()};Need (EqualBytes ([IO.File]::ReadAllBytes($p)) $prior) 'Lock refusal changed original'
  Invoke-OwnedProducer $r $producer;Need (([IO.File]::ReadAllText($p)|ConvertFrom-Json).result -ceq 'ok') 'Lock release retry failed'
}
Check 'supplement pipeline saved identity will be consumed by actual frontend' {
  Invoke-OwnedProducer (Join-Path $Root 'pipeline') $producer
}
if($Filter -eq 'supplement readback'){
  Check 'supplement readback fault never acknowledges a different committed document' {
    $r=Join-Path $Root 'readback';Rejected {Invoke-OwnedProducer $r $producer};Need ([IO.File]::ReadAllText((MainPath $r)) -ceq '{}') 'Readback seam did not execute actual disk change'
  }
}

$debt=@()
$record=@{psVersion=$PSVersionTable.PSVersion.ToString();cases=@($results.ToArray());debt=@($debt);scope='AST selected actual producer/helper functions only; actual owned file IO; injected commit seam only in commit-fault; no full installer/admin/CIM/Host/HC/network'}
$record|ConvertTo-Json -Depth 8|Set-Content -LiteralPath (Join-Path $Root 'RESULT.json') -Encoding UTF8
if(@($results.ToArray()|Where-Object{-not $_.ok}).Count -gt 0){exit 1}
`;
  writeFileSync(worker,script,'utf8');
  const {spawnSync}=await import('node:child_process');const shells=['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe','C:\\Users\\DaVe\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\native\\powershell\\pwsh.exe'];const runs:any[]=[];
  for(const [i,shell] of shells.entries()){assert(existsSync(shell),'Required existing PS runtime missing');const dir=join(output,'ps-'+i),temp=join(output,'ps-'+i+'-temp');mkdirSync(temp);const args=['-NoLogo','-NoProfile','-ExecutionPolicy','Bypass','-File',worker,'-Source',source,'-Root',dir,...(filter?['-Filter',filter]:[])],started=performance.now();const r=spawnSync(shell,args,{windowsHide:true,encoding:'utf8',timeout:15000,env:{...process.env,TEMP:temp,TMP:temp}});writeFileSync(join(output,'ps-'+i+'.stdout.log'),r.stdout??'');writeFileSync(join(output,'ps-'+i+'.stderr.log'),r.stderr??'');runs.push({pid:r.pid,declaredEnvironment:{TEMP:temp,TMP:temp},shell,sha256:createHash('sha256').update(readFileSync(shell)).digest('hex'),exitCode:r.status,signal:r.signal,elapsedMs:performance.now()-started,args,result:existsSync(join(dir,'RESULT.json'))?JSON.parse(readFileSync(join(dir,'RESULT.json'),'utf8').replace(/^\uFEFF/,'')):null,error:r.error?String(r.error):null});}
  const frontend:any[]=[];
  if(!filter || 'supplement pipeline saved identity will be consumed by actual frontend'.includes(filter)){
    for(const [i,run] of runs.entries()){
      try{
        assert(run.exitCode===0,'PS producer failed before frontend consume');const froot=join(output,'ps-'+i,'pipeline'),config=resolveFanHostConfig(froot);config.hostDirectory=join(froot,'payload');config.hcRuntimeDirectory=join(froot,'runtime');config.hcAssemblyPath=join(config.hcRuntimeDirectory,'HandheldCompanion.dll');let installerCalls=0;
        const io:FanHostDeploymentIo={exists:async p=>existsSync(p),readTextFile:async p=>new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(readFileSync(p)),sha256File:async p=>createHash('sha256').update(readFileSync(p)).digest('hex'),runInstaller:async()=>{installerCalls++;throw Error('Pipeline must use actual producer record');}};
        const decision=await resolveFanHostDeployment(config,join(froot,'state'),io);assert(decision==='record-hit'&&installerCalls===0,'Actual frontend rejected or reinstalled actual PS record');frontend.push({ps:run.result.psVersion,ok:true,decision,installerCalls});
      }catch(error){frontend.push({ps:run.result?.psVersion,ok:false,error:String(error)});}
    }
  }
  const record={atUtc:new Date().toISOString(),source:sourcePin,consumer:{path:resolvePath('tools/fan_host_lifecycle_selftest.ts'),sha256:createHash('sha256').update(readFileSync('tools/fan_host_lifecycle_selftest.ts')).digest('hex')},runs,frontend,ok:runs.every(x=>x.exitCode===0&&x.result)&&frontend.every(x=>x.ok),familyComplete:false,sourceDrift:createHash('sha256').update(readFileSync(source)).digest('hex')!==sourcePin.sha256};writeFileSync(join(output,'RESULT.json'),JSON.stringify(record,null,2));console.log(JSON.stringify({ok:record.ok,runs:runs.map(x=>({ps:x.result?.psVersion,exitCode:x.exitCode,failed:x.result?.cases.filter((c:any)=>!c.ok),debt:x.result?.debt,error:x.error}))}));if(!record.ok)process.exitCode=1;
}

async function main(): Promise<void> {
  if (process.argv.includes('--deployment-writer')) { await deploymentWriterOnly(); return; }
  if (process.argv.includes('--auth-config')) { await authConfigOnly(); return; }
  if (process.argv.includes('--deployment-config')) { await deploymentConfigOnly(); return; }
  assert(isLegacyUnauthenticatedFanHostHealth({ status: 200, body: '{"host":"YeManFanHost","protocolVersion":2}' }, 2),
    'legacy host health classifier must accept an unauthenticated protocol-2 response');
  assert(!isLegacyUnauthenticatedFanHostHealth({ status: 401, body: '{"error":"API_SESSION_REQUIRED"}' }, 2),
    'legacy host health classifier must reject an authenticated token mismatch response');
  assert(!isLegacyUnauthenticatedFanHostHealth({ status: 200, body: '{"host":"other-service","protocolVersion":2}' }, 2),
    'legacy host health classifier must reject an unrelated loopback service');
  // Validate the active worktree source. A stale absolute migration copy can
  // otherwise make lifecycle gates pass while the packaged FanHost diverges.
  const hostSource = readFileSync('FanLab/real-host/Program.cs', 'utf8');
  // Read the bridge under test from the active worktree as well.
  const bridgeSource = readFileSync('src/bridge/fanHost.ts', 'utf8');
  const deploymentSource = readFileSync('src/bridge/fanHost/deployment.ts', 'utf8');
  const apiSource = readFileSync('src/bridge/api.ts', 'utf8');
  const nativeSource = readFileSync('native/main.cpp', 'utf8');
  const profileCallbackSources = [
    'deps/handheldcompanion-runtime/source/Devices/MSI/ClawA1M.cs',
    'deps/handheldcompanion-runtime/source/Devices/Lenovo/LegionGo.cs',
    'deps/handheldcompanion-runtime/source/Devices/Lenovo/LegionGoTablet2.cs',
    'deps/handheldcompanion-runtime/source/Devices/ASUS/ROGAlly.cs',
  ].map((path) => readFileSync(path, 'utf8'));
  const deviceMatrix = readFileSync('FanLab/evidence/HC-DEVICE-MATRIX-BATCH03-20260817.md', 'utf8');
  const mappedMatrixClasses = [...deviceMatrix.matchAll(/^\| `([^`]+)` .*\| `SourceMappedFan` \|$/gm)].map((match) => match[1]);
  const unsupportedMatrixClasses = [...deviceMatrix.matchAll(/^\| `([^`]+)` .*\| `UnsupportedNoFanCapability` \|$/gm)].map((match) => match[1]);
  const routeRegistryStart = hostSource.indexOf('private static IReadOnlyDictionary<string, FanRoute> BuildFanRoutes()');
  const routeRegistryEnd = hostSource.indexOf('\n    private void LoadAssemblyAndFactory()', routeRegistryStart);
  const routeRegistrySource = hostSource.slice(routeRegistryStart, routeRegistryEnd);
  assert(mappedMatrixClasses.length === 70 && unsupportedMatrixClasses.length === 10,
    'frozen HC Batch 03 device matrix must remain 70 mapped fan classes plus 10 unsupported classes');
  const routeMentionsClass = (name: string) =>
    routeRegistrySource.includes(`"${name}"`) ||
    routeRegistrySource.includes(`.Devices.${name}"]`) ||
    // FAN-942 R2 corrected Apex's actual namespace; the frozen matrix uses its leaf name.
    (name === 'OneXPlayerApex' && routeRegistrySource.includes('routes["HandheldCompanion.Devices.OneXPlayer.OneXPlayerApex"]'));
  const absentMappedClasses = mappedMatrixClasses.filter((name) => !routeMentionsClass(name));
  const includedUnsupportedClasses = unsupportedMatrixClasses.filter((name) => routeMentionsClass(name));
  assert(routeRegistryStart >= 0 && routeRegistryEnd > routeRegistryStart &&
    absentMappedClasses.length === 0 && includedUnsupportedClasses.length === 0,
  `Host route registry drifted from HC Batch 03 matrix; missing=${absentMappedClasses.join(',')}; unsupported=${includedUnsupportedClasses.join(',')}`);
  assert(routeRegistrySource.includes('routes["HandheldCompanion.Devices.OneXPlayer.OneXPlayerApex"]') &&
    !routeRegistrySource.includes('routes["HandheldCompanion.Devices.OneXPlayerApex"]'),
  'Apex must use the exact HC OneXPlayer namespace, never the historical root namespace');
  assert(routeRegistrySource.includes('routes["HandheldCompanion.Devices.GPDWin4"] = new FanRoute') &&
    routeRegistrySource.includes('FanRestoreStrategy.GpdWin4HcRelease') &&
    !/GPDWin4_20(?:23|24).*GpdWin4HcRelease/.test(routeRegistrySource),
  'GPD Win4 0x1060 unlock must remain restricted to the old GPDWin4 factory route');
  // FAN-938 R6 D8（裁决 §P5）：公共恢复 owner 不变量必须**参数化覆盖全登记路线**。上文的
  // mappedMatrixClasses（70 条 SourceMappedFan 类）已被断言等于 Host 登记路线集合，即登记域。
  // 逐条登记路线断言：①恢复 owner 是唯一的公共路径——桥侧恢复 owner 区不按任何登记路线名分支
  // （即公共修复对全登记路线生效，不要求逐机型改写设备代码）；②逐路线 writer/restore 仍归
  // Host/HC，桥侧公共 owner 区未复制或越权改写某条路线的 writer/restore 常量。
  const ts: typeof import('typescript') = createRequire(resolvePath('package.json'))('typescript');
  const bridge = ts.createSourceFile('fanHost.ts', bridgeSource, ts.ScriptTarget.Latest, true);
  const lifecycleClass = bridge.statements.find(node => ts.isClassDeclaration(node) && node.name?.text === 'FanHostLifecycle');
  assert(lifecycleClass && ts.isClassDeclaration(lifecycleClass), 'D8: production FanHostLifecycle class is required');
  const method = (name: string) => lifecycleClass.members.find(
    (node): node is import('typescript').MethodDeclaration => ts.isMethodDeclaration(node) && node.name.getText(bridge) === name,
  );
  const ownerStart = method('noteRecoveryIntentPending'), ownerEnd = method('close');
  const mutation = method('mutateWithBoundedRetry');
  assert(ownerStart && ownerEnd && mutation && ownerStart.pos < mutation.pos && mutation.end < ownerEnd.pos,
    'D8: production owner bounds must contain the shared mutation method');
  const manualRoute = "'HandheldCompanion.Devices.GPDWin4'";
  let manualRouteAt = -1;
  const hasConjunct = (node: import('typescript').Expression, text: string): boolean => node.getText(bridge) === text ||
    (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken &&
      (hasConjunct(node.left, text) || hasConjunct(node.right, text)));
  const findManualRoute = (node: import('typescript').Node, explicit = false): void => {
    if (ts.isIfStatement(node)) {
      const firstAttempt = hasConjunct(node.expression, 'attempt === 0') && hasConjunct(node.expression, 'explicitControl');
      findManualRoute(node.expression, explicit);
      findManualRoute(node.thenStatement, explicit || firstAttempt);
      if (node.elseStatement) findManualRoute(node.elseStatement, explicit);
      return;
    }
    if (explicit && ts.isStringLiteral(node) && node.getText(bridge) === manualRoute) {
      assert(manualRouteAt === -1, 'D8: only the original manual Win4 route may be exempt');
      manualRouteAt = node.getStart(bridge);
    }
    ts.forEachChild(node, child => findManualRoute(child, explicit));
  };
  findManualRoute(mutation);
  assert(manualRouteAt >= 0 && mutation.getText(bridge).includes("const explicitControl = context.action === 'apply' || context.action === 'apply-preset';"),
    'D8: the Win4 exception must be inside the explicit first-attempt path');
  // Exclude just the factory literal; all other route references are checked.
  const recoveryOwnerRegion = bridgeSource.slice(ownerStart.getStart(bridge), manualRouteAt) +
    bridgeSource.slice(manualRouteAt + manualRoute.length, ownerEnd.getStart(bridge));
  assert(recoveryOwnerRegion.includes('private scheduleRecoveryTick') &&
    recoveryOwnerRegion.includes('private async runRecoveryTick') &&
    recoveryOwnerRegion.includes('private async replayResumeCurve'),
  'D8: the bridge must own exactly one common recovery owner (noteRecoveryIntentPending -> scheduleRecoveryTick/runRecoveryTick -> replayResumeCurve)');
  const d8PerRouteRecoveryOverrides = mappedMatrixClasses.filter((name) => recoveryOwnerRegion.includes(name));
  assert(d8PerRouteRecoveryOverrides.length === 0,
    `D8: the common recovery owner must not branch on any registered route; per-route recovery overrides found for ${d8PerRouteRecoveryOverrides.join(',')}`);
  const asusRestoreStart = hostSource.indexOf('private void MarkHcOemReleaseCallbackCompleted()');
  const asusRestoreBody = hostSource.slice(asusRestoreStart, asusRestoreStart + 1600);
  const hcOpenCoreStart = hostSource.indexOf('private void OpenCore()');
  const hcOpenCoreEnd = hostSource.indexOf('\n    public void OpenEvents()', hcOpenCoreStart);
  const hcOpenCoreBody = hostSource.slice(hcOpenCoreStart, hcOpenCoreEnd);
  // Stale-anchor remap (2026-09-26, FAN-926R batch): the section16 batch split
  // `OpenEventsCore()` into `OpenEventsBeginCore()` (invokes the HC virtual
  // Device method and begins the bounded restore-open) and
  // `OpenEventsFinalizeCore()` (post-boundary bookkeeping). The assertion below
  // is about the invocation boundary, so it must anchor on the Begin core.
  const hcOpenEventsCoreStart = hostSource.indexOf('private HcDeviceOpenNeed OpenEventsBeginCore()');
  const hcOpenEventsCoreEnd = hostSource.indexOf('\n    private void OpenEventsFinalizeCore(', hcOpenEventsCoreStart);
  const hcOpenEventsCoreBody = hostSource.slice(hcOpenEventsCoreStart, hcOpenEventsCoreEnd);
  const releaseStart = hostSource.indexOf('public object Release(JsonElement body)');
  const releaseEnd = hostSource.indexOf('\n    public object Suspend(JsonElement body)', releaseStart);
  const releaseBody = hostSource.slice(releaseStart, releaseEnd);
  const acquireStart = hostSource.indexOf('public FanLease AcquireControl()');
  const acquireEnd = hostSource.indexOf('\n    public FanLease Heartbeat', acquireStart);
  const acquireBody = hostSource.slice(acquireStart, acquireEnd);
  const ensureLeaseStart = hostSource.indexOf('private void EnsureLease(string leaseId)');
  const ensureLeaseEnd = hostSource.indexOf('\n    private void LogIgnoredLeaseForSafetyCleanup', ensureLeaseStart);
  const ensureLeaseBody = hostSource.slice(ensureLeaseStart, ensureLeaseEnd);
  // R1（FAN-926R 唤醒租约裁决 §3.2.5）**因本裁决改要求**：`ExpireLease` 现在必须按
  // "创建它的那个租约"自证身份（签名带 callbackLeaseId/generation），迟到回调不得处置新租约。
  // 锚点同步到新的生产入口，并把"缺失/重复"变成清晰测试错误，避免再次静默取到空串。
  const expireLeaseStart = hostSource.indexOf('private void ExpireLease(string callbackLeaseId, long callbackLeaseGeneration)');
  if (expireLeaseStart < 0 || hostSource.indexOf('private void ExpireLease(', expireLeaseStart + 1) >= 0) {
    throw new Error('R1: ExpireLease(string,long) 生产入口必须恰好存在一处');
  }
  const expireLeaseEnd = hostSource.indexOf('\n    // Lease loss is an emergency cleanup path', expireLeaseStart);
  if (expireLeaseEnd <= expireLeaseStart) {
    throw new Error('R1: ExpireLease 边界定位失败（end<=start 或锚点缺失）');
  }
  const expireLeaseBody = hostSource.slice(expireLeaseStart, expireLeaseEnd);
  const timeoutReturnedStart = hostSource.indexOf('private void OnTimedOutHcOperationReturned(RealHcBackend.TimedOutHcReturn receipt)');
  const timeoutReturnedEnd = hostSource.indexOf('\n    private void OnBackendFanDispatchFailure', timeoutReturnedStart);
  const timeoutReturnedBody = hostSource.slice(timeoutReturnedStart, timeoutReturnedEnd);
  assert(timeoutReturnedStart >= 0 && timeoutReturnedEnd > timeoutReturnedStart &&
    timeoutReturnedBody.includes('backend.IsFanDispatchOwnerCurrent(receipt.ReturnOwner)') &&
    timeoutReturnedBody.indexOf('backend.IsFanDispatchOwnerCurrent(receipt.ReturnOwner)') <
      timeoutReturnedBody.indexOf('var operationSucceeded = receipt.OperationSucceeded;') &&
    hostSource.includes('var returnOwner = CaptureFanDispatchOwner();') &&
    hostSource.includes('new TimedOutHcReturn(workItem.Failure is null, returnOwner)'),
  'FAN968: timeout natural-return receipt must reject a retired owner before affecting current control');
  assert(hostSource.includes('VerifyActiveCurveSession') &&
    hostSource.includes('realBackend?.VerifyActiveCurveSession()') &&
     hostSource.includes('hcOemReleaseCallbackCompleted') &&
    hostSource.includes('private void OpenHcDevice()') &&
    hostSource.includes('Invoke(device, "Open")') &&
    !hostSource.includes('StartHcDeviceManager();') &&
    hostSource.includes('Invoke(device!, "OpenEvents")') &&
    // Stale-assertion remap (2026-09-26, FAN-926R batch). The section16 batch
    // replaced the polling helper `EnsureHcDeviceOpenForRestore()` with the
    // bounded, callback-verified `BeginHcDeviceOpenForRestore()` state machine.
    // The original intent - "a restore must reach the HC device through one
    // bounded, callback-confirmed open path and must not invent a HID/ACPI
    // wait" - is preserved and tightened here: the new contract is pinned
    // explicitly and the removed helper must not come back as a call.
    hostSource.includes('private HcDeviceOpenNeed BeginHcDeviceOpenForRestore()') &&
    hostSource.includes('return BeginHcDeviceOpenForRestore();') &&
    hostSource.includes('private enum HcDeviceOpenNeed { None, WaitForDeviceInserted }') &&
    hostSource.includes('InvokeHcDeviceInserted(device);') &&
    hostSource.includes('hc-device-open-confirmed') &&
    hostSource.includes('hc-device-inserted.dispatched') &&
    !hostSource.includes('EnsureHcDeviceOpenForRestore();') &&
    !hostSource.includes('HC_DEVICE_NOT_OPEN_FOR_RESTORE') &&
    !hostSource.includes('private void WaitForHcDeviceReady()') &&
    !hostSource.includes('HC_DEVICE_OPEN_TIMEOUT') &&
    hostSource.includes('private void CloseHcDevice()') &&
    hostSource.includes('Invoke(device!, "Close")') &&
    hostSource.includes('CaptureHcProfileTemplate();') &&
    (hostSource.includes('CloneHcPowerProfilePreservingFanState(') ||
      hostSource.includes('CloneHcPowerProfile(')) &&
    hostSource.includes('ApplyPowerProfile(BuildPowerProfile(Array.Empty<double>(), software: false));') &&
    hostSource.includes('restore.close-hc-failure') &&
    hostSource.includes('HC Close 资源清理失败，等待重试') &&
    asusRestoreStart >= 0 &&
    hostSource.includes('ApplyPowerProfile(BuildPowerProfile(Array.Empty<double>(), software: false));') &&
    hostSource.includes('private bool ConfirmAsusOemReadback(') &&
    hostSource.includes('private bool TryReadAsusDefaults(') &&
    !hostSource.includes('private bool TryWriteAsusDefaultsDirect(') &&
    hostSource.includes('InvokeStaticMember(acpi, "GetFanCurve"') &&
    hostSource.includes('restore.asus-default-readback-unconfirmed') &&
    !hostSource.includes('restore.asus-default-direct-fallback') &&
    !hostSource.includes('CaptureAsusBaseline') &&
    !hostSource.includes('OpenFanOnlyDevice') &&
    !hostSource.includes('CloseDeviceWithoutManagerFactory') &&
    hostSource.includes('public bool HcVirtualCloseReturned { get; set; }') &&
    hostSource.includes('public bool HcDeviceManagerStopCompleted { get; set; }') &&
    hostSource.includes('public bool OemPhysicalOwnershipConfirmed { get; set; }') &&
    hostSource.includes('hc-callback-only-physical-unknown'),
  'ROG restore must use HC Hardware profile first; default curve readback is diagnostic-only');
  assert(releaseStart >= 0 && releaseEnd > releaseStart &&
    releaseBody.includes('RestoreHardware(close: false)') &&
    !releaseBody.includes('RestoreHardware(close: true)') &&
    acquireStart >= 0 && acquireEnd > acquireStart &&
    acquireBody.includes('RestoreHardware(close: false)') &&
    !acquireBody.includes('RestoreHardware(close: true)') &&
    ensureLeaseStart >= 0 && ensureLeaseEnd > ensureLeaseStart &&
    ensureLeaseBody.includes('RestoreHardware(close: false)') &&
    !ensureLeaseBody.includes('RestoreHardware(close: true)') &&
    expireLeaseStart >= 0 && expireLeaseEnd > expireLeaseStart &&
    // R1（FAN-926R §3.2.9）**因本裁决改要求**：ExpireLease 的释放调用现在带**责任来源**
    // `cause: "lease-expiry"`，字面量 `RestoreHardware(close: false)` 后面是逗号而不是右括号。
    // 断言意图不变（必须 close:false 释放、绝不得 close:true），锚点放宽到不带右括号的前缀。
    expireLeaseBody.includes('RestoreHardware(close: false') &&
    !expireLeaseBody.includes('RestoreHardware(close: true') &&
    timeoutReturnedStart >= 0 && timeoutReturnedEnd > timeoutReturnedStart &&
    timeoutReturnedBody.includes('var completedHcClose =') &&
    timeoutReturnedBody.includes('(completedHcClose || backend.OemRestoreVerified)') &&
    timeoutReturnedBody.includes('hc.timeout-returned-after-completed-boundary') &&
    timeoutReturnedBody.includes('hc.timeout-returned-close-failure-after-oem-restore') &&
    hostSource.includes('TimedOutOperationReturned?.Invoke(receipt)') &&
    hostSource.includes('new TimedOutHcReturn(workItem.Failure is null, returnOwner)') &&
    hostSource.includes('var timedOut = realBackend.OperationTimedOut;') &&
    hostSource.includes('state.HcCloseCleanupPending = true;') &&
    bridgeSource.includes('function assertHcSessionClosed(state: FanState, context: string): void') &&
    bridgeSource.includes('HC Open/OpenEvents 会话仍未释放') &&
    bridgeSource.includes('HC DeviceManager 清理尚未完成') &&
    hostSource.includes('return false;'),
  'HC profile release must not close the device, and any post-restore Close exception must preserve OEM proof without reporting success');
  const verifySessionStart = hostSource.indexOf('private void VerifyActiveCurveSessionCore()');
  const verifySessionEnd = hostSource.indexOf('\n    public void RestoreOem()', verifySessionStart);
  const verifySessionBody = hostSource.slice(verifySessionStart, verifySessionEnd);
  assert(verifySessionStart >= 0 && verifySessionEnd > verifySessionStart &&
    verifySessionBody.includes('EnsureHcSessionReadyForControl()') &&
    !verifySessionBody.includes('GetFan') &&
    !verifySessionBody.includes('GetSmartFanMode') &&
    !verifySessionBody.includes('GetShiftValue') &&
    !hostSource.includes('FAN_ROUTE_CONFLICT') &&
    !hostSource.includes('CaptureGenericEcBaseline') &&
    !hostSource.includes('ConfirmAppliedMsiCurve') &&
    !hostSource.includes('ConfirmAppliedLenovoCurve'),
  'lease heartbeat must validate only the live HC session, never infer external ownership from vendor readback');
  assert(hostSource.includes('HC_SESSION_ROUTE_LOST') &&
    hostSource.includes('skipOemRestore: routeLost') &&
    hostSource.includes('CloseHcSessionForLifecycle(stopDeviceManager, skipOemRestore)'),
  'HID route loss must use the resident HC Close/unbind owner without a second OEM callback');
  const systemPendingStart = hostSource.indexOf('private object SuspendUnlocked()');
  const systemPendingEnd = hostSource.indexOf('private ResumeAdmission StartAutomaticResumeUnlocked(', systemPendingStart);
  const systemPendingBody = hostSource.slice(systemPendingStart, systemPendingEnd);
  // D1（FAN-926R 重钉/恢复/导出裁决 §3）**因本裁决改要求**：SystemPending 不再"无条件
  // skipOemRestore=true / Close-first"。现行合同 = "有写历史且会话仍有效 ⇒ 关闭 HC 前做一次
  // **有界**默认模式恢复；否则显式 not-attempted"，并由三轴决策事件记账。
  // 本条要证明的意图逐条保留并收紧：① SuspendUnlocked 仍只走 CloseForSystemPending；
  // ② 不得在系统电源通知路径上做无条件 close:true 复原或直接 RestoreOem；
  // ③ 撤回"默认模式是否已交还"的证据口径（not-observed）与恢复重试的 Close-first 归属不变；
  // ④ 不得回到无条件 skipOemRestore/clearOemEvidence=true。
  assert(systemPendingStart >= 0 && systemPendingEnd > systemPendingStart &&
    systemPendingBody.includes('CloseForSystemPending()') &&
    !systemPendingBody.includes('RestoreHardware(close: true') &&
    !systemPendingBody.includes('RestoreOem(') &&
    hostSource.includes('power.suspend-preclose-release-decision') &&
    hostSource.includes('skipOemRestore: !preCloseReleaseAttempted') &&
    hostSource.includes('clearOemEvidence: false') &&
    !hostSource.includes('skipOemRestore: true') &&
    !hostSource.includes('clearOemEvidence: true') &&
    hostSource.includes('state.OemRestoreEvidence = "not-observed"') &&
    hostSource.includes('recoveryRetryUsesSystemPendingClose') &&
    hostSource.includes('FanLifecycleCloseOrchestrator.Execute(') &&
    hostSource.includes('release: !skipOemRestore && state.HardwareWritesObserved && !state.OemRestoreConfirmed') &&
    hostSource.includes('close: () => realBackend.Close(stopDeviceManager),') &&
    hostSource.includes('releaseStillInFlight: () => realBackend.OperationTimedOut') &&
    !hostSource.includes('ExecuteRestoreBeforeCloseBoundary'),
  'F4 SystemPending must stay on the bounded, explicitly-decided HC close-first contract: no unconditional pre-close OEM/default write and no fabricated physical ownership');
  // 920 §8.0-D B5 remap: the old assertion pinned deleted symbols (recoverAfterHidRemoval /
  // private recoveryOwner / 'Open -> OpenEvents -> lease'). The deletion is self-documented in
  // fanHost.ts (E9 T0 trim, L1923-1924). Intent preserved: the bridge must keep exactly one
  // recovery owner and must rebuild only after a stable route snapshot.
  // Current equivalent: recovery ownership belongs to the Host's serialized recovery worker
  // (no second frontend guard/retry owner); rebuild reads a read-only getState() snapshot
  // first and then re-writes the curve through the event-driven applyMutation path.
  // 920-v1.2 W1: the single bounded retry is the shared mutateWithBoundedRetry helper, and
  // resume() re-writes through it (v2 no longer calls applyMutation with a bare single shot).
  // G7（FAN-926R 执行单 §3.3）**因本裁决改要求**：resume() 现在把"准入 + 单次入队执行"整个
  // 交给 mutateWithBoundedRetry（重试/等待一律在队列**外**），重放体抽到 replayResumeCurve()，
  // 因此箭头函数调用点变成"重放体内部的 await this.applyMutation(this.desiredCurve…)"。
  // 断言意图不变：唯一恢复 owner + 先只读快照再走同一 applyMutation 重写曲线。
  const replayStart = bridgeSource.indexOf('  private async replayResumeCurve(');
  const replayReadStart = bridgeSource.indexOf('    let remote: FanState | null = null;', replayStart);
  const replayReadEnd = bridgeSource.indexOf('    // §3.3.2：这段只读快照', replayReadStart);
  assert(replayStart >= 0 && replayReadStart > replayStart && replayReadEnd > replayReadStart,
    'resume replay must retain an identifiable authenticated state-read boundary');
  const replayRead = bridgeSource.slice(replayReadStart, replayReadEnd);
  assert(bridgeSource.includes('recovery worker is the only retry owner') &&
    bridgeSource.includes('recoverLockedHostBeforeStart / recoverAfterMutationFailure / recoverAfterHidRemoval / isObservedRouteLoss 已删') &&
    !bridgeSource.includes('private recoveryOwner') &&
    !bridgeSource.includes('recoverAfterHidRemoval(') &&
    replayRead.includes("try { remote = await this.adapter.getState(undefined, 'resume-readback'); }") &&
    replayRead.includes('if (isTerminalFanControlRefusal(error)) {') &&
    replayRead.includes('this.parkTerminalControlRefusal(intentRevision, generation, readProcess, readEpoch, error);') &&
    replayRead.includes('throw error;') &&
    !replayRead.includes('.catch(() => null)') &&
    method('replayResumeCurve')?.getText(bridge).includes('this.applyMutation(this.desiredCurve as readonly FanNode[], intentRevision, undefined, assertWakeWriteCurrent)') &&
    method('resume')?.getText(bridge).includes('this.resumeInternal(publishedWake)') &&
    /this\.mutateWithBoundedRetry\(\s*context,\s*\(\) => this\.replayResumeCurve\(context, publishedWake\),/.test(method('resumeInternal')?.getText(bridge) ?? ''),
  'bridge must retain one recovery owner and a read-only replay snapshot that preserves declared refusals while allowing ordinary read uncertainty');
  // 920 §8.0-D B5 remap: the old assertion demanded "a resident ten-second guard with unbounded
  // retry". Its `!RECOVERY_WINDOW_MS` / `!RECOVERY_MAX_ATTEMPTS` clauses directly contradicted
  // 920 §6.2 (one 60-second budget per recovery event, never refreshed, no unbounded retry), and
  // the guard keep-alive chain was deleted in E9 (self-documented in fanHost.ts L2026-2028).
  // Intent preserved: no second resident retry owner, no unbounded retry, no AC/DC-triggered
  // fan recovery.
  assert(bridgeSource.includes('YMCC no longer schedules a') &&
    bridgeSource.includes('resident fan-guard loop.') &&
    bridgeSource.includes('armFanGuard / disarmFanGuard / emitFanGuardState 已删（guard 保活链不复活）') &&
    bridgeSource.includes('private desiredCurve: FanNode[] | null = null;') &&
    !bridgeSource.includes('private fanGuardArmed = false;') &&
    !bridgeSource.includes('runFanGuardOnce') &&
    !bridgeSource.includes('scheduleFanGuard') &&
    !bridgeSource.includes('FAN_GUARD_RESUME_PENDING') &&
    !bridgeSource.includes('const RECOVERY_WINDOW_MS = 60_000;') &&
    !bridgeSource.includes('const RECOVERY_MAX_ATTEMPTS = 3;') &&
    !bridgeSource.includes('notifyPowerSourceChanged('),
  'fan recovery must not add a second resident guard/retry owner, must not retry unboundedly, and must not be AC/DC triggered');
  const launcherClass = bridge.statements.find(node => ts.isClassDeclaration(node) && node.name?.text === 'NativeFanHostLauncher');
  assert(launcherClass && ts.isClassDeclaration(launcherClass), 'production Fan launcher class is required');
  const launcherMethod = (name: string) => launcherClass.members.find(
    node => ts.isMethodDeclaration(node) && node.name.getText(bridge) === name,
  )?.getText(bridge) ?? '';
  const residentRecovery = launcherMethod('recoverPreviousHost');
  const findOwner = residentRecovery.indexOf('const verifiedOwner = await this.findExactHostOwner(config,');
  const checkPair = residentRecovery.indexOf('await this.requireSharedPowerHost(config, { ...previousInstance, executable: config.hostExecutable });');
  const sendClose = residentRecovery.indexOf('closeResponse = await http.request(');
  const sendShutdown = residentRecovery.indexOf('const shutdownResponse = await http.request(');
  assert(launcherMethod('findExactHostOwner').includes('await proc.identity(ownerPid)') &&
    findOwner >= 0 && findOwner < checkPair && checkPair < sendClose && sendClose < sendShutdown &&
    residentRecovery.includes('await this.resolveExactHostInstance(config, verifiedOwner)') &&
    bridgeSource.includes('proc.findExact(config.hostExecutable)') &&
    bridgeSource.includes('let legacyHealth: { status: number; body: string } | undefined;') &&
    bridgeSource.includes('旧 Fan Host 会话令牌不匹配') &&
    bridgeSource.includes('isLegacyUnauthenticatedFanHostHealth(legacyHealth, config.protocolVersion)') &&
    bridgeSource.includes('旧 Fan Host 健康响应来自非当前 YeManFanHost') &&
    residentRecovery.includes('const liveWrites = closedState?.hardwareWritesEnabled === true || closedState?.hardwareWrites === true;') &&
    bridgeSource.includes('function hasExplicitIncompleteHcCloseEvidence(state: unknown, requireDeviceManagerStop: boolean): boolean') &&
    (bridgeSource.match(/hasExplicitIncompleteHcCloseEvidence\(closedState, true\)/g) ?? []).length >= 2 &&
    bridgeSource.includes('function hasAcceptedStoppedHcCloseEvidence(state: unknown): boolean') &&
    bridgeSource.includes("typeof remote.state === 'string'") &&
    bridgeSource.includes('HC Close 资源清理在等待窗口内未完成'),
  'startup recovery must verify the exact loopback Host process before sending close/shutdown and reject live-write or incomplete HC Close telemetry');
  const startup = launcherMethod('startCore');
  const prepareResident = launcherMethod('recoverPreviousHostBeforePayloadMutation');
  const adoptResident = startup.indexOf('tryAdoptAuthenticatedResidentHost(config)');
  const prePayloadRecovery = startup.indexOf('recoverPreviousHostBeforePayloadMutation(config, assertCurrent)');
  const adoptAfterRecover = startup.indexOf('resident-host-adopted-after-recover');
  const liveSessionKept = bridgeSource.indexOf('resident-host-live-session-kept');
  // FAN-927 §2（2026-09-27 用户批准）：部署验证收敛到 ensureFanHostDeployment 的唯一入口
  // （正常开启只核对小部署记录；记录缺失/不匹配才在内部调用 installAndVerifyPayload 做一次
  // 完整验证）。锚点从旧的"每次启动都跑安装器"改为这个唯一入口，顺序语义保持不变。
  const payloadInstall = startup.indexOf('ensureFanHostDeployment(config, fanStateDirectory, assertCurrent, options)');
  const tokenCreation = startup.indexOf('const nextToken = createSessionToken()');
  assert(adoptResident >= 0 && prePayloadRecovery > adoptResident && adoptAfterRecover > prePayloadRecovery && liveSessionKept >= 0 && payloadInstall > adoptAfterRecover && tokenCreation > payloadInstall &&
    bridgeSource.includes('private async tryAdoptAuthenticatedResidentHost(config: FanHostConfig): Promise<FanHostProcess | null>') &&
    bridgeSource.includes('resident-host-adopted') &&
    bridgeSource.includes('resident-host-live-unresolved-identity') &&
    bridgeSource.includes('isLiveResidentFanState(remoteState)') &&
    bridgeSource.includes('rememberDesiredCurve') &&
    bridgeSource.includes('adopted?: boolean') &&
    prepareResident.includes('await this.recoverPreviousHost(config, assertCurrent);') &&
    prepareResident.includes('会话文件缺失但端点要求会话令牌') &&
    prepareResident.includes('已拒绝无认证关闭请求') &&
    prepareResident.includes('旧 Fan Host 会话文件缺失且健康端点不可用') &&
    prepareResident.includes('FAN_SHARED_POWER_PAIR_REQUIRED') &&
    !prepareResident.includes('this.recoverLegacyUnauthenticatedHost('),
  'startup must adopt a live authenticated Host before Close/shutdown, then recover leftovers before mutating payload ACL/files');
  assert(apiSource.includes("fanStateDir: () => invoke<string>('app.fanStateDir', {}, { timeoutMs: 5000 })") &&
    nativeSource.includes('static std::wstring fan_host_state_dir()') &&
    nativeSource.includes('ipc_on("app.fanStateDir"') &&
    nativeSource.includes('const auto path = fan_host_state_dir() + L"\\\\YeManFanHost.session";') &&
    bridgeSource.includes('const fanStateDirectory = await app.prepareFormalFanSession(undefined, options);') &&
    bridgeSource.includes("const legacyPath = joinWindowsPath(legacyDataDirectory, 'fan-host\\\\YeManFanHost.session');") &&
    bridgeSource.includes('Fan Host 会话令牌未可靠落盘') &&
    bridgeSource.includes('const persistedToken = (await fs.readTextFile(config.sessionTokenPath, 4096)).trim();'),
  'renderer, native exit recovery and emergency tooling must share one stable session location, and the capability must be read back before any Host can launch');

  const keepaliveMayStart = nativeSource.indexOf('static bool fanLeaseKeepaliveMayRun()');
  const keepaliveTickStart = nativeSource.indexOf('static void fanLeaseKeepaliveTick()');
  const keepalivePostStart = nativeSource.indexOf('static bool fanLeaseKeepalivePostHeartbeat(');
  const keepaliveObserveStart = nativeSource.lastIndexOf('static void fanLeaseKeepaliveObserveHttp(');
  // FAN-927 §3/§5：keepalive 观察入口之后新增了**独立的** Fan 活动记录区（它必须认
  // /api/enable 与 /api/preset 才可能记录活动意图）。这里把"keepalive tick 体内不得出现
  // enable/preset"的旧锚点收窄到该新区块之前，保持原判据不放松：它约束的是续租 tick，
  // 不是活动记录这一独立职责。
  const fanActivitySectionStart = nativeSource.indexOf('// ── FAN-927（2026-09-27 用户批准 §3/§5）：Fan 活动记录', keepaliveTickStart);
  const keepaliveTickBody = nativeSource.slice(
    keepaliveTickStart,
    fanActivitySectionStart > keepaliveTickStart ? fanActivitySectionStart : keepaliveObserveStart,
  );
  const keepalivePostBody = nativeSource.slice(keepalivePostStart, keepaliveTickStart);
  const keepaliveMayBody = nativeSource.slice(keepaliveMayStart, keepalivePostStart);
  // FAN956: physical Fan Ready is separate from shared UI/game wake filtering.
  const fanWriteAdmissionStart = nativeSource.indexOf('static bool fanHostPowerMayWrite()');
  const fanWriteAdmissionEnd = nativeSource.indexOf('static bool fanHostPowerMayResume()', fanWriteAdmissionStart);
  const fanWriteAdmissionBody = nativeSource.slice(fanWriteAdmissionStart, fanWriteAdmissionEnd);
  assert(keepaliveMayStart >= 0 && keepaliveTickStart > keepaliveMayStart && keepalivePostStart > keepaliveMayStart &&
    keepaliveObserveStart > keepaliveTickStart && keepalivePostStart < keepaliveTickStart &&
    keepaliveMayBody.includes('fanHostPowerMayWrite()') &&
    fanWriteAdmissionStart >= 0 && fanWriteAdmissionEnd > fanWriteAdmissionStart &&
    fanWriteAdmissionBody.includes('g_fanPhysicalWake.ready(g,entry)') &&
    fanWriteAdmissionBody.includes('kHardwareAllowed') &&
    fanWriteAdmissionBody.includes('kNotificationPending') &&
    fanWriteAdmissionBody.includes('powerObservationCurrent(&readSharedSystemPower, power)') &&
    // Display-only entries are not Fan suspend boundaries. Sample and
    // recheck the same control-qualified entry around the Ready decision.
    fanWriteAdmissionBody.includes('const auto entry=sgLatestKernelControlSuspendEntryFileTime();') &&
    fanWriteAdmissionBody.includes('entry==sgLatestKernelControlSuspendEntryFileTime()') &&
    !fanWriteAdmissionBody.includes('g_sgLatestSleepEntryFileTime.load') &&
    fanWriteAdmissionBody.includes('fanHostPhysicalWakeCurrent()') &&
    keepaliveTickBody.includes('fanLeaseKeepaliveMayRun()') &&
    keepaliveTickBody.includes('fanLeaseKeepalivePostHeartbeat') &&
    keepaliveTickBody.includes('fanLeaseKeepaliveReceiptCurrentLocked(leaseId,logLeaseSequence,receiptPower)') &&
    keepalivePostBody.includes('L"/api/heartbeat"') &&
    !keepaliveTickBody.includes('/api/enable') &&
    !keepaliveTickBody.includes('/api/preset') &&
    !keepalivePostBody.includes('/api/enable') &&
    nativeSource.includes('fanLeaseKeepaliveDisarm("power-suspend")') &&
    nativeSource.includes('fanLeaseKeepaliveShutdown();') &&
    nativeSource.includes('native-lease-keepalive-success'),
  'native fan keepalive may only POST /api/heartbeat while Ready and must disarm on confirmed sleep/exit');
  assert(hostSource.includes('private bool HasLiveHardwareSession()') &&
    hostSource.includes('internal static bool HasLiveHardwareSessionForSelfTest(') &&
    hostSource.includes('if (!HasLiveHardwareSession()) return;') &&
    hostSource.includes('state.UnknownState = HasLiveHardwareSession();') &&
    !hostSource.includes('state.UnknownState = state.OpenCalled || state.HardwareWritesObserved;') &&
    !hostSource.includes('var hardwareSessionActive = state.OpenCalled || state.HardwareWritesObserved'),
  'historical HardwareWritesObserved must never be used as the live HC ownership gate');
  const staleHandlerStart = hostSource.indexOf('private void OnBackendTemperatureMonitorStale(RealHcBackend.TemperatureStaleSignal signal)');
  const staleHandlerEnd = hostSource.indexOf('\n    internal void MarkOperationTimeoutForSelfTest()', staleHandlerStart);
  const staleHandlerBody = hostSource.slice(staleHandlerStart, staleHandlerEnd);
  assert(hostSource.includes('public Action<Exception>? FanDispatchFailure { get; set; }') &&
    hostSource.includes('public Action<TemperatureStaleSignal>? TemperatureMonitorStale { get; set; }') &&
    hostSource.includes('TemperatureMonitorStale?.Invoke(signal)') &&
    hostSource.includes('ReferenceEquals(source, cpuTemperatureMonitor)') &&
    hostSource.includes('signal.HealthRevision == Volatile.Read(ref temperatureHealthRevision)') &&
    hostSource.includes('FanDispatchFailure?.Invoke(ex)') &&
    hostSource.includes('realBackend.TemperatureMonitorStale = signal => CompletePublicResourceOwner(() => OnBackendTemperatureMonitorStale(signal));') &&
    staleHandlerStart >= 0 && staleHandlerEnd > staleHandlerStart &&
    staleHandlerBody.includes('realBackend.IsTemperatureStaleCurrent(signal)') &&
    staleHandlerBody.indexOf('realBackend.IsTemperatureStaleCurrent(signal)') <
      staleHandlerBody.indexOf('RestoreHardware(close: false)') &&
    staleHandlerBody.includes('RestoreHardware(close: false)') &&
    staleHandlerBody.indexOf('state.State = "Ready";') > staleHandlerBody.indexOf('RestoreHardware(close: false)') &&
    staleHandlerBody.indexOf('state.UnknownState = false;') > staleHandlerBody.indexOf('RestoreHardware(close: false)') &&
    staleHandlerBody.indexOf('FaultLocked') > staleHandlerBody.indexOf('return;'),
  'a stale isolated temperature sample must restore OEM and remain resumable; only failed recovery may fault-lock');
  assert(hcOpenCoreStart >= 0 && hcOpenCoreEnd > hcOpenCoreStart &&
    hcOpenCoreBody.indexOf('StartHcDeviceManager();') < 0 &&
    hcOpenCoreBody.indexOf('WaitForHcDeviceReadyBeforeOpen();') >= 0 &&
    hcOpenCoreBody.indexOf('OpenHcDevice();') > hcOpenCoreBody.indexOf('WaitForHcDeviceReadyBeforeOpen();') &&
    hcOpenEventsCoreStart >= 0 && hcOpenEventsCoreEnd > hcOpenEventsCoreStart &&
    !hcOpenEventsCoreBody.includes('StartHcDeviceManager();') &&
    hcOpenEventsCoreBody.includes('Invoke(device!, "OpenEvents")') &&
    hostSource.includes('public bool HcCloseIsOwed => IsOpen || (openAttempted && hcOpenInvocationStarted);') &&
    (hostSource.includes('hcDeviceManagerLifecycle = "not-started/no-stop-required";') ||
      hostSource.includes('ManagerFactoryNotStarted')),
  'fan-only activation order must be IsReady probe -> Open -> OpenEvents; a failed Open must not manufacture a DeviceManager stop or Close write');
  assert(hcOpenCoreBody.includes('openAttempted = false;') &&
    hcOpenCoreBody.includes('oemBaselineCaptured = false;') &&
    hostSource.includes('A failed HC Open() is not an active fan session') &&
    hostSource.includes('MainWindow simply stops before OpenEvents') &&
    hostSource.includes('if (realBackend.IsOpen || realBackend.OpenAttempted)') &&
    hostSource.includes('state.OpenCalled = false;') &&
    hostSource.includes('state.State = "AwaitingControl";'),
  'a failed HC Open clears the Host session boundary and cannot enter fabricated restore');
  assert(hostSource.includes('HOST_EVENTS_NOT_OPEN') &&
    hostSource.includes('if (realBackend is not null && (!state.OpenCalled || !state.OpenEventsCalled))'),
  'lease admission cannot precede HC OpenEvents');
  const directHostWriters = [
    'WriteEcByte', 'WriteMsiWmiFanTable',
    'WriteMsiWmiData', 'ApplyMsiFanCurve', 'ApplyMsiHcDefaultRelease',
    'ApplyLenovoFanCurve', 'ApplyLenovoHcDefaultTable',
    'ApplyLegionGo2FanCurve', 'ApplyLegionGo2OemRelease',
    'ApplySmartFanModeBaseline', 'InvokeSetFanControl',
  ];
  // The inherited EC route binds the existing HC transport once. No other caller may reference it.
  const writerSource = hostSource.replace(/^[ \t]*\/\/[^\r\n]*/gm, '');
  const inheritedEcClass = /^    private sealed class InheritedEcFanWriter\r?\n([\s\S]*?)^    }/m.exec(writerSource)?.[1];
  const inheritedEcReferences = writerSource.match(/\bECRamDirectWriteByte\b/g) ?? [];
  const inheritedEcBinding = inheritedEcClass?.match(/^        internal static InheritedEcFanWriter\? Bind\(object target, FanRoute\? route\)\r?\n([\s\S]*?)^        }/m)?.[1];
  const inheritedEcRouteAllowed = inheritedEcClass === undefined ? inheritedEcReferences.length === 0 :
    inheritedEcReferences.length === 1 &&
    /SupportsRoute\(FanRoute\? route\)\s*=>\s*route is\s*\{\s*Kind:\s*FanRouteKind\.GenericDuty,\s*RestoreStrategy:\s*FanRestoreStrategy\.GenericEcControl\s*\}/.test(inheritedEcClass) &&
    /if \(!SupportsRoute\(route\)\) return null;\s+var root = InheritedRoot\(target\);\s+if \(root is null\) return null;\s+var boundary = target\.GetType\(\)\.GetMethod\("ECRamDirectWriteByte"\)/.test(inheritedEcBinding ?? '') &&
    inheritedEcClass.includes('control?.DeclaringType != root || duty?.DeclaringType != root') &&
    inheritedEcClass.includes('boundary.DeclaringType != root || boundary.ReturnType != typeof(bool)');
  assert(directHostWriters.every((name) => !hostSource.includes(name)) && inheritedEcRouteAllowed &&
    hostSource.includes('ApplyPowerProfile(profile, msiNodes: nodes, msiAdmissionEpoch: admittedGateEpoch);') &&
    hostSource.includes('ApplyPowerProfile(BuildPowerProfile(Array.Empty<double>(), software: false));') &&
    hostSource.includes('Route?.RestoreStrategy == FanRestoreStrategy.MsiHcDefaultRelease') &&
    hostSource.includes('ApplyMsiFamilyCurve(originalNodes, profile, sourceName, msiAdmissionEpoch);') &&
    hostSource.includes('MsiFamilyFanCurve.Apply(nodes, new ReflectionMsiFanTransport(target)') &&
    hostSource.includes('Invoke(device, "ReleaseMsiFanControl", "oem-restore")') &&
    hostSource.includes('else if (UsesBackendFanWriter)') &&
    hostSource.includes('ApplyAsusCurveViaBackend(profile);'),
  'approved route writer boundary must stay scoped to HC callback, admitted inherited EC, MSI fan-only transport, or selected ASUS backend; no unreviewed Host vendor writer');
  assert(profileCallbackSources.every((source) => (source.match(/\bsource\b/g) ?? []).length === 1) &&
    /Enum\.Parse\(updateType,\s*"Background"(?:,\s*ignoreCase:\s*false)?\)/.test(hostSource),
  'HC device fan callbacks must remain UpdateSource-independent; Host uses the upstream Background context');
  const temperatureDispatchStart = hostSource.indexOf('private void OnHcCpuTemperatureChanged(HWiNFOTemperatureMonitor source, float? value)');
  const dutyDispatchStart = hostSource.indexOf('private void WriteFanProfileDuty(', temperatureDispatchStart);
  const temperatureWriterStart = hostSource.indexOf('private void SetFanProfileTemperature(object fanProfile, float temperature)', dutyDispatchStart);
  const speedReaderStart = hostSource.indexOf('private double ReadFanProfileSpeed(object fanProfile)', temperatureWriterStart);
  assert(temperatureDispatchStart >= 0 && dutyDispatchStart > temperatureDispatchStart &&
    temperatureWriterStart > dutyDispatchStart && speedReaderStart > temperatureWriterStart,
    'HC temperature dispatch and its device/profile helpers must retain separate identifiable boundaries');
  const temperatureDispatchBody = hostSource.slice(temperatureDispatchStart, dutyDispatchStart);
  const dutyDispatchBody = hostSource.slice(dutyDispatchStart, temperatureWriterStart);
  const temperatureWriterBody = hostSource.slice(temperatureWriterStart, speedReaderStart);
  const hcPowerProfileDispatches = hostSource.match(/Invoke\("PowerProfileManager_Applied"/g) ?? [];
  const hcFanDutyDispatches = dutyDispatchBody.match(/Invoke\(currentDevice,\s*"SetFanDuty",\s*fanDutyDispatchArgs\)/g) ?? [];
  const temperatureArgsReuse = temperatureDispatchBody.includes('SetFanProfileTemperature(fanProfile, temp)') &&
    temperatureWriterBody.includes('temperatureDispatchArgs[0] = temperature') &&
    temperatureWriterBody.includes('Invoke(fanProfile, "SetTemperature", temperatureDispatchArgs)') &&
    temperatureWriterBody.includes('ReferenceEquals(fanTemperatureWriterProfile, fanProfile)') &&
    temperatureWriterBody.includes('method.CreateDelegate<Action<double>>(fanProfile)');
  const admission = temperatureDispatchBody.indexOf('RequireCurrentPublicPower();');
  const sampleCheck = temperatureDispatchBody.indexOf('!TryAcceptTemperatureSample(source, out _)', admission);
  const dutyArgsReuse = admission >= 0 && sampleCheck > admission &&
    temperatureDispatchBody.indexOf('DispatchAuthorizedFanDuty(duty, null);') > sampleCheck &&
    dutyDispatchBody.includes('fanDutyDispatchArgs[0] = duty') &&
    dutyDispatchBody.includes('ReferenceEquals(fanDutyWriterDevice, currentDevice)') &&
    dutyDispatchBody.includes('method.CreateDelegate<Action<double>>(currentDevice)');
  assert(hcPowerProfileDispatches.length === 1 && hcFanDutyDispatches.length === 1 &&
    temperatureArgsReuse && dutyArgsReuse &&
    !temperatureDispatchBody.includes('temp < 0') && !temperatureDispatchBody.includes('temp > 100'),
  'generic HC profile dispatch and temperature/duty helpers must retain exact profile/device ownership, one reusable fallback, and unclamped HC temperature semantics');
  assert(hostSource.includes('HWiNFOTemperatureMonitor') &&
    hostSource.includes('ReadSnapshot') &&
    hostSource.includes('SelectTemperatureForSelfTest') &&
    hostSource.includes('HWiNFO.shared-memory') &&
    hostSource.includes('SharedMemoryNames') &&
    hostSource.includes('ReadArray') &&
    hostSource.includes('legacyLhmAssembly') &&
    hostSource.includes('Do not make startup depend on being able to hash that optional file') &&
    hostSource.includes('OnHcCpuTemperatureSampled'),
  'temperature monitor must consume the existing fresh HWiNFO snapshot, keep invalid/stale data out of HC fan dispatch, and avoid making startup depend on hashing the legacy HC monitor assembly');
  const engineCloseStart = hostSource.indexOf('public object Close()');
  const engineCloseBody = hostSource.slice(engineCloseStart, engineCloseStart + 1800);
  const resumeGate = hostSource.slice(hostSource.indexOf('public bool TryAllowWritesAfterResume('),
    hostSource.indexOf('internal long SuspendGateEpochForResume'));
  const closeCheck = resumeGate.indexOf('if (Volatile.Read(ref closeWriteBlocked) != 0) return false;');
  assert(engineCloseStart >= 0 &&
    engineCloseBody.indexOf('BlockWritesForClose();') >= 0 &&
    engineCloseBody.indexOf('BlockWritesForClose();') < engineCloseBody.indexOf('lock (gate)') &&
    hostSource.includes('Volatile.Write(ref closeWriteBlocked, 1);') &&
    hostSource.includes('realBackend?.BlockWritesForClose();') &&
    closeCheck >= 0 && resumeGate.indexOf('Interlocked.CompareExchange(ref writeAllowEpoch') > closeCheck &&
    hostSource.includes('"HOST_CLOSING"'),
  'close must block future temperature/API writes before waiting on the Host engine lock, and a late Resume must not reopen that gate');

  const disabledAdapter = new FakeAdapter();
  const disabledLauncher = new FakeLauncher();
  const disabled = newFanLifecycle({ enabled: false, adapter: disabledAdapter, launcher: disabledLauncher });
  const disabledGate = await disabled.start();
  await disabled.suspend();
  await disabled.resume();
  await disabled.close();
  assert(disabled.state === 'disabled', 'dark launch must remain disabled');
  assert(disabledAdapter.calls.length === 0 && disabledLauncher.calls.length === 0,
    'dark launch must not call adapter or launcher');
  assert(!evaluateFanDeviceGate({ ok: false, supported: false, reason: 'unsupported' }).allowed,
    'unsupported handshake must fail closed');
  assert(evaluateFanDeviceGate({
    ok: true,
    supported: true,
    deviceClass: 'HandheldCompanion.Devices.GPDWin4',
    fanRoute: 'GenericDuty',
  }).allowed && !evaluateFanDeviceGate({
    ok: true,
    supported: true,
    deviceClass: 'HandheldCompanion.Devices.GPDWin4',
    fanRoute: 'GenericDuty',
  }).writeReady, 'mapped but unverified HC route must pass handshake-only gate without enabling writes');
  assert(!disabledGate.allowed, 'disabled gate result must be denied');

  // A mapped-but-unverified route may remain visible for handshake UX, but a
  // control request must stop before Open() and never enter recovery/fault
  // handling as if hardware had been touched.
  const readOnlyAdapter = new FakeAdapter();
  readOnlyAdapter.handshakeResult = {
    ...readOnlyAdapter.handshakeResult,
    deviceClass: 'HandheldCompanion.Devices.GPDWin4',
    fanRoute: 'GenericDuty',
    fanRouteWriteReady: false,
  };
  const readOnlyLifecycle = newFanLifecycle({ enabled: true, adapter: readOnlyAdapter, launcher: new FakeLauncher(), heartbeatIntervalMs: 0 });
  const readOnlyGate = await readOnlyLifecycle.start();
  assert(readOnlyGate.allowed && !readOnlyGate.writeReady, 'unverified mapped route must be handshake-visible but not write-ready');
  let readOnlyRejected = false;
  try { await readOnlyLifecycle.apply([{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 20 }, { tempC: 70, dutyPercent: 50 }, { tempC: 100, dutyPercent: 90 }]); }
  catch { readOnlyRejected = true; }
  assert(readOnlyRejected && !readOnlyAdapter.calls.includes('open'), 'unverified route must reject before Open()');
  await readOnlyLifecycle.close();

  const adapter = new FakeAdapter();
  const launcher = new FakeLauncher();
  const lifecycle = newFanLifecycle({ enabled: true, adapter, launcher, heartbeatIntervalMs: 0 });
  const gate = await lifecycle.start();
  assert(gate.allowed && lifecycle.state === 'awaiting-control', 'authorized device must handshake without enabling control');
  assert(lifecycle.coordinatorSnapshot.phase === 'awaiting-hc-ready',
    'handshake must establish only a FanHost session, not HC SystemReady');
  assert(adapter.calls.slice(0, 1).join(',') === 'handshake',
    'startup call order must begin with handshake-only');
  await lifecycle.apply([{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 20 }, { tempC: 60, dutyPercent: 45 }, { tempC: 100, dutyPercent: 90 }]);
  assert(lifecycle.state === 'ready', 'explicit apply must enable control');
  assert(lifecycle.coordinatorSnapshot.phase === 'ready',
    'coordinator must become ready only after Open/OpenEvents/lease admission');
  assert(adapter.calls.slice(0, 5).join(',') === 'handshake,open,open-events,acquire,enable',
    'first apply must open -> open-events -> acquire -> enable');
  lifecycle.setPowerGeneration(1);
  await lifecycle.suspend();
  assert(lifecycle.state === 'suspended', 'suspend must reach suspended');
  const suspendCalls = adapter.calls.slice(5).join(',');
  // 920 §8.0-D B5 remap: suspend used to send exactly one adapter.suspend (the HC virtual Close).
  // E9 moved that single Close owner to the Host/native F4 path, so the frontend now sends zero
  // messages and only clears its own lease/session (fanHost.ts L1800-1810, self-documented:
  // "suspend 零消息 ... 不发 adapter.suspend/协商"). Intent preserved: exactly one owner performs
  // the HC Close, and the frontend must not duplicate it.
  assert(suspendCalls === '',
    `suspend must send no adapter message; the Host is the single HC Close owner (calls=${suspendCalls})`);
  lifecycle.observePowerBoundary('resuming', 1);
  lifecycle.observePowerBoundary('resume-ready', 1);
  await lifecycle.resume();
  assert(lifecycle.state === 'ready', 'resume must rebuild through one serialized event-driven attempt');
  // 920 §8.0-D B5 remap: the old expectation was 'state,resume,handshake,open,open-events,acquire,enable'
  // (guard + adapter.resume negotiation window). E9 replaced that with: one read-only state snapshot,
  // re-acquire the lease, then rewrite the curve via applyMutation (fanHost.ts L1830-1842,
  // self-documented "无 adapter.resume/协商/观察窗"). suspend() now adds zero calls, so the resume
  // slice starts at index 5 instead of 6.
  // R2（FAN-926R 唤醒租约与有界等待裁决 §4.2）**因本裁决改要求**：resume 在**入队前**必须先做
  // 一次只读的恢复期准入探测（只在睡眠/恢复窗内发生），确认宿主是"恢复中"才进入有界等待；
  // 因此该窗口内的读取次数由 1 次变为 2 次（探测 + 入队后按权威快照回灌会话标志）。
  // 这不是放宽：宿主侧仍必须由同一序列化事务完成 Open/OpenEvents/lease/Enable，
  // 且"宿主自己重建"的用例（slowResume）必须在协调器会话完整后才算成功。
  assert(adapter.calls.slice(5).join(',') === 'state,state,acquire,enable',
    `resume must probe the resume window once before queueing, then read one state snapshot, re-acquire the lease and rewrite the curve (calls=${adapter.calls.slice(5).join(',')})`);

  // Without an armed guard the resume() path must still wait for the Host's own
  // SystemReady rebuild to leave Resuming, then complete the coordinator
  // session before the caller reports F5 success. A Host that answered the
  // first /api/resume with 'Resuming' must never be treated as already
  // recovered (HC SystemReady keeps the device open in its own task).
  const slowResumeAdapter = new FakeAdapter();
  slowResumeAdapter.autoHostResume = true;
  slowResumeAdapter.autoResumeCurve = [{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 25 }, { tempC: 70, dutyPercent: 70 }, { tempC: 100, dutyPercent: 100 }];
  const slowResume = newFanLifecycle({ enabled: true, adapter: slowResumeAdapter, launcher: new FakeLauncher(), heartbeatIntervalMs: 0 });
  const slowResumeGate = await slowResume.start();
  assert(slowResumeGate.allowed && slowResume.state === 'awaiting-control', 'slow-resume host must handshake first');
  // applyPreset without explicit nodes deliberately does not arm the guard, so
  // resume() exercises the direct (non-guard) SystemReady observation path.
  await slowResume.applyPreset('balanced');
  assert(slowResume.state === 'ready', 'slow-resume preset must enable control');
  slowResume.setPowerGeneration(1);
  await slowResume.suspend();
  assert(slowResume.state === 'suspended', 'slow-resume host must suspend');
  slowResume.observePowerBoundary('resuming', 1);
  slowResume.observePowerBoundary('resume-ready', 1);
  await slowResume.resume();
  // 920 §8.0-D B5 remap: this scenario applies a preset without explicit nodes, so no
  // desiredCurve exists at resume time. E9's event-driven resume restores the coordinator
  // session only and then waits for the user (fanHost.ts L1843-1846 "无曲线：仅恢复协调状态"),
  // so 'awaiting-control' is the intended outcome rather than a half-open session.
  // Intent preserved: the coordinator session must be complete (phase=ready) before the caller
  // reports F5 success, and the state must be a control-capable one (not suspended/unknown).
  assert(slowResume.state === 'awaiting-control' && slowResume.coordinatorSnapshot.phase === 'ready' &&
    slowResume.controlReady === true,
  `a Host that resumes with its own rebuild must complete the coordinator session before F5 success (state=${slowResume.state}, phase=${slowResume.coordinatorSnapshot.phase}, controlReady=${slowResume.controlReady})`);
  await slowResume.close();

  // WebView2 recreation after sleep must reattach the Suspended Host, keep the
  // Fan handshake visible, and let the coordinator resume complete SystemReady
  // without Close/shutdown/relaunch.
  // G7（FAN-926R 执行单 §3.2）**因本裁决改要求**：本代唤醒窗内宿主尚报 Suspended 时，
  // 桥只能**只读等待**，不得在它仍报 Suspended 时写入/重建。旧替身"永久 Suspended 也
  // 照写"正是被本裁决关闭的形态。现在替身像真实 Host 一样走完自己的 resume（resume-ready
  // 之后在有限轮询内转为可接管）；断言意图不变：复用常驻 Host 完成重建，不得
  // Close/shutdown/重新拉起。
  class AdoptedSuspendedAdapter extends FakeAdapter {
    private probes = 0;
    async getState(timeoutMs?: number) {
      this.calls.push('state');
      this.stateTimeouts.push(timeoutMs);
      this.probes += 1;
      return state(this.probes >= 2 ? 'Ready' : 'Suspended');
    }
    async resume() {
      this.calls.push('resume');
      return state('Resumed');
    }
  }
  class AdoptedLauncher implements FanHostLauncher {
    readonly calls: string[] = [];
    async start(_config: ReturnType<typeof resolveFanHostConfig>): Promise<FanHostProcess> {
      this.calls.push('start');
      return { pid: 16040, executable: 'fake-host.exe', adopted: true };
    }
    async stop(_process: FanHostProcess): Promise<void> { this.calls.push('stop'); }
  }
  const adoptedAdapter = new AdoptedSuspendedAdapter();
  const adoptedLauncher = new AdoptedLauncher();
  const adoptedLifecycle = newFanLifecycle({
    enabled: true, adapter: adoptedAdapter, launcher: adoptedLauncher, heartbeatIntervalMs: 0,
  });
  const adoptedGate = await adoptedLifecycle.start();
  assert(adoptedGate.allowed && adoptedLifecycle.state === 'suspended',
    `adopted Suspended Host must handshake without fault-locking (state=${adoptedLifecycle.state})`);
  assert(adoptedLauncher.calls.join(',') === 'start' && !adoptedAdapter.calls.includes('close') && !adoptedAdapter.calls.includes('shutdown'),
    `adopted start must not Close/shutdown the resident Host (launcher=${adoptedLauncher.calls.join(',')}, calls=${adoptedAdapter.calls.join(',')})`);
  adoptedLifecycle.rememberDesiredCurve([{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 30 }, { tempC: 70, dutyPercent: 75 }, { tempC: 100, dutyPercent: 100 }]);
  adoptedLifecycle.setPowerGeneration(2);
  adoptedLifecycle.observePowerBoundary('resuming', 2);
  adoptedLifecycle.observePowerBoundary('resume-ready', 2);
  await adoptedLifecycle.resume();
  assert(adoptedLifecycle.state === 'ready',
    `coordinator resume after adopted sleep must rebuild control (state=${adoptedLifecycle.state}, calls=${adoptedAdapter.calls.join(',')})`);
  // 920 §8.0-D B5 remap: adapter.resume is no longer called (E9 event-driven resume,
  // fanHost.ts L1814-1842). Intent preserved: an adopted resume must use the resident Host
  // (read one read-only state snapshot from it) and must never launch or stop a replacement.
  assert(adoptedAdapter.calls.includes('state') && !adoptedLauncher.calls.includes('stop') &&
    adoptedLauncher.calls.join(',') === 'start',
    `adopted resume must use the resident Host (state snapshot) instead of launching a replacement (launcher=${adoptedLauncher.calls.join(',')}, calls=${adoptedAdapter.calls.join(',')})`);
  await adoptedLifecycle.close();

  // A protocol-2 resident may be transport-healthy while its HC lifecycle
  // evidence is unavailable. Never promote that snapshot to SystemReady: the
  // next explicit control action must use the normal Open/OpenEvents path.
  class AdoptedReadyAdapter extends FakeAdapter {
    constructor(private readonly includeLifecycleTelemetry: boolean) { super(); }
    async getState(timeoutMs?: number): Promise<FanState> {
      this.calls.push('state');
      this.stateTimeouts.push(timeoutMs);
      const remote = state('Ready');
      remote.protocolVersion = '2';
      remote.hardwareWritesEnabled = true;
      remote.lease = { leaseId: 'resident-lease', generation: 37 };
      remote.leaseGeneration = 37;
      if (this.includeLifecycleTelemetry) {
        remote.openCalled = true;
        remote.openEventsCalled = true;
      }
      return remote;
    }
  }
  const incompleteResident = newFanLifecycle({
    enabled: true, adapter: new AdoptedReadyAdapter(false), launcher: new AdoptedLauncher(), heartbeatIntervalMs: 0,
  });
  const incompleteResidentGate = await incompleteResident.start();
  assert(incompleteResidentGate.allowed && incompleteResident.state === 'awaiting-control' &&
    incompleteResident.coordinatorSnapshot.phase === 'awaiting-hc-ready',
  'a protocol-2 resident without explicit Open/OpenEvents telemetry must not admit HC ready');
  await incompleteResident.close();

  const completeResidentAdapter = new AdoptedReadyAdapter(true);
  const completeResident = newFanLifecycle({
    enabled: true, adapter: completeResidentAdapter, launcher: new AdoptedLauncher(), heartbeatIntervalMs: 0,
  });
  const completeResidentGate = await completeResident.start();
  assert(completeResidentGate.allowed && completeResident.state === 'ready' &&
    completeResident.coordinatorSnapshot.phase === 'ready' &&
    completeResidentAdapter.calls.join(',') === 'handshake,state',
  'only a complete remote F5 snapshot may restore ready without duplicate Open/OpenEvents');
  await completeResident.close();

  // A failed initial enable arms the resident guard for observation, but the
  // timer must not become a second HC recovery owner. Only the application
  // power transaction may call the explicit resume path.
  const guardRetryAdapter = new FakeAdapter();
  guardRetryAdapter.handshakeFailures = 3;
  const guardRetryLifecycle = newFanLifecycle({
    enabled: true,
    adapter: guardRetryAdapter,
    launcher: new FakeLauncher(),
    heartbeatIntervalMs: 0,
    fanGuardIntervalMs: 5,
  });
  const guardRetryCurve = [{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 20 }, { tempC: 70, dutyPercent: 60 }, { tempC: 100, dutyPercent: 100 }];
  let guardInitialFailure = false;
  try { await guardRetryLifecycle.apply(guardRetryCurve); } catch { guardInitialFailure = true; }
  assert(guardInitialFailure, 'the first guarded startup should expose its immediate failure to the caller');
  const guardRetryInitialCalls = guardRetryAdapter.calls.length;
  await new Promise<void>((resolve) => setTimeout(resolve, 100));
  assert(guardRetryLifecycle.state !== 'ready',
    `the observation-only guard must not recover a failed startup (state=${guardRetryLifecycle.state}, calls=${guardRetryAdapter.calls.join(',')})`);
  assert(guardRetryAdapter.calls.slice(guardRetryInitialCalls).every((call) => call === 'state') &&
    !guardRetryAdapter.calls.includes('enable') && !guardRetryAdapter.calls.includes('resume'),
    `the ten-second guard must observe only and never start, resume, or write HC (calls=${guardRetryAdapter.calls.join(',')})`);
  await guardRetryLifecycle.disable();
  const callsAfterGuardDisable = guardRetryAdapter.calls.length;
  await new Promise<void>((resolve) => setTimeout(resolve, 15));
  assert(guardRetryAdapter.calls.length === callsAfterGuardDisable, 'manual disable must disarm the resident fan guard');
  await guardRetryLifecycle.close();

  // The explicit coordinator resume may perform its HC recovery attempt, but
  // the resident guard must not turn an Enable failure into automatic writes.
  const guardGiveUpAdapter = new FakeAdapter();
  const guardGiveUpLifecycle = newFanLifecycle({
    enabled: true,
    adapter: guardGiveUpAdapter,
    launcher: new FakeLauncher(),
    heartbeatIntervalMs: 0,
    fanGuardIntervalMs: 5,
  });
  await guardGiveUpLifecycle.start();
  await guardGiveUpLifecycle.apply(guardRetryCurve);
  guardGiveUpLifecycle.setPowerGeneration(1);
  await guardGiveUpLifecycle.suspend();
  guardGiveUpLifecycle.observePowerBoundary('resuming', 1);
  guardGiveUpLifecycle.observePowerBoundary('resume-ready', 1);
  guardGiveUpAdapter.enableFailures = 5;
  let firstGuardEnableRejected = false;
  try { await guardGiveUpLifecycle.resume(); } catch { firstGuardEnableRejected = true; }
  const explicitResumeEnableCount = guardGiveUpAdapter.calls.filter((call) => call === 'enable').length;
  await new Promise<void>((resolve) => setTimeout(resolve, 100));
  const guardedEnableCount = guardGiveUpAdapter.calls.filter((call) => call === 'enable').length;
  await new Promise<void>((resolve) => setTimeout(resolve, 25));
  assert(firstGuardEnableRejected && guardedEnableCount === explicitResumeEnableCount &&
    guardGiveUpAdapter.calls.filter((call) => call === 'enable').length === guardedEnableCount,
    `the observation-only guard must not retry failed Enable automatically (count=${guardGiveUpAdapter.calls.filter((call) => call === 'enable').length}, calls=${guardGiveUpAdapter.calls.join(',')})`);
  await guardGiveUpLifecycle.close();
  await lifecycle.close();
  assert(lifecycle.state === 'stopped', 'close must stop a resumed host');
  assert(adapter.calls.slice(-2).join(',') === 'close,shutdown', 'close must confirm then request Host shutdown');
  assert(launcher.calls.join(',') === 'start,stop', 'host process must be stopped exactly once');

  // HC Window_Closed does not require a separate Hardware-profile callback.
  // A ROG Close can therefore return with no generic OEM acknowledgement;
  // the complete virtual Close + DeviceManager Stop boundary must still let
  // the parent process shut down without posting a second close request.
  const directCloseAdapter = new FakeAdapter();
  directCloseAdapter.directHcCloseWithoutHardwareCallback = true;
  const directCloseLauncher = new FakeLauncher();
  const directClose = newFanLifecycle({ enabled: true, adapter: directCloseAdapter, launcher: directCloseLauncher, heartbeatIntervalMs: 0 });
  await directClose.start();
  await directClose.apply([{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 20 }, { tempC: 70, dutyPercent: 60 }, { tempC: 100, dutyPercent: 100 }]);
  await directClose.close();
  assert(directClose.state === 'stopped' && directCloseAdapter.calls.slice(-2).join(',') === 'close,shutdown' &&
    directCloseAdapter.calls.filter((call) => call === 'close').length === 1 &&
    directCloseLauncher.calls.join(',') === 'start,stop',
  'a complete HC Window_Closed boundary without a Hardware callback must stop once, not fault-lock or re-close');

  // A curve remembered before sleep is never permission to write after the
  // next handshake downgrades the route. The guard reports this attempt as a
  // failure, keeps its timer armed, and never writes through the downgraded
  // route.
  const resumeReadOnlyAdapter = new FakeAdapter();
  const resumeReadOnly = newFanLifecycle({ enabled: true, adapter: resumeReadOnlyAdapter, launcher: new FakeLauncher(), heartbeatIntervalMs: 0 });
  await resumeReadOnly.start();
  await resumeReadOnly.apply([{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 20 }, { tempC: 70, dutyPercent: 60 }, { tempC: 100, dutyPercent: 100 }]);
  resumeReadOnly.setPowerGeneration(1);
  await resumeReadOnly.suspend();
  resumeReadOnly.observePowerBoundary('resuming', 1);
  resumeReadOnly.observePowerBoundary('resume-ready', 1);
  // 920 §8.0-D B5 remap (finding F-1, characterised in VALIDATION §4.1):
  // the old lever overrode handshakeResult.fanRouteWriteReady, which only worked because the old resume
  // re-handshaked and re-latched writeReady. The event-driven resume no longer re-handshakes
  // (fanHost.ts L1814-1842), so writeReady keeps its startup value (L1193/L1461) and the write-readiness
  // authority is now the Host, surfacing here as a rejected enable.
  // Intent preserved: a route that CANNOT write must still reject after the bounded retry, must not
  // reopen HC, and the UI must drop control.
  // 920-v1.2 W1: resume() now shares the single bounded retry (mutateWithBoundedRetry). One transient
  // enable failure therefore auto-recovers (that is the intended T0-R behaviour); a *persistent* refusal
  // is modelled by enableFailures=2 so both bounded attempts fail and the rejection outcome holds.
  resumeReadOnlyAdapter.enableFailures = 2;
  let resumeReadOnlyRejected = false;
  try { await resumeReadOnly.resume(); } catch { resumeReadOnlyRejected = true; }
  const postResumeReadOnlyCalls = resumeReadOnlyAdapter.calls.slice(5);
  const fanViewSource = readFileSync('src/views/FanView.vue', 'utf8');
  assert(resumeReadOnlyRejected &&
    postResumeReadOnlyCalls.filter((call) => call === 'enable').length === 2 &&
    !postResumeReadOnlyCalls.includes('open') &&
    fanViewSource.includes('controlActive.value = false;') &&
    fanViewSource.includes('setFanControlActive(false);') &&
    fanViewSource.includes('stopTelemetry();'),
  `a resume that cannot write must be rejected after the bounded retry, must not reopen HC, and the UI must drop control (rejected=${resumeReadOnlyRejected}, state=${resumeReadOnly.state}, calls=${postResumeReadOnlyCalls.join(',')})`);
  await resumeReadOnly.close();

  // The normal application-exit path starts from active software control.
  // HC Window_Closed delegates the ownership handoff to CurrentDevice.Close,
  // then the authenticated Host may shut down.
  const directExitAdapter = new FakeAdapter();
  directExitAdapter.handshakeResult = {
    ...directExitAdapter.handshakeResult,
    deviceClass: 'HandheldCompanion.Devices.XboxROGAllyX',
    deviceIdentity: { manufacturer: 'ASUSTEK COMPUTER INC.', model: 'ROG Xbox Ally X RC73XA_RC73XA', product: 'RC73XA' },
  };
  const directExitLauncher = new FakeLauncher();
  const directExit = newFanLifecycle({ enabled: true, adapter: directExitAdapter, launcher: directExitLauncher, heartbeatIntervalMs: 0 });
  await directExit.start();
  await directExit.apply([{ tempC: 0, dutyPercent: 0 }, { tempC: 42, dutyPercent: 28 }, { tempC: 70, dutyPercent: 58 }, { tempC: 100, dutyPercent: 100 }]);
  await directExit.close();
  assert(directExit.state === 'stopped', 'active-control application exit must reach stopped');
  assert(directExitAdapter.calls.join(',') === 'handshake,open,open-events,acquire,enable,close,shutdown',
    'active-control exit must call the Host HC Close boundary once before shutdown');
  assert(directExitLauncher.calls.join(',') === 'start,stop',
    'active-control exit must stop its Host once after confirmed restore');

  // Power notifications and a UI click may arrive almost together. The
  // lifecycle queue must finish the already-admitted HC curve request, then
  // follow HC SystemPending's one Close boundary. There must be no write
  // after the suspend transaction starts.
  const enableThenSleepAdapter = new FakeAdapter();
  const enableThenSleep = newFanLifecycle({ enabled: true, adapter: enableThenSleepAdapter, launcher: new FakeLauncher(), heartbeatIntervalMs: 0 });
  await enableThenSleep.start();
  const enableBeforeSleep = enableThenSleep.apply([{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 20 }, { tempC: 70, dutyPercent: 60 }, { tempC: 100, dutyPercent: 100 }]);
  enableThenSleep.setPowerGeneration(1);
  const sleepAfterEnable = enableThenSleep.suspend();
  await Promise.all([enableBeforeSleep, sleepAfterEnable]);
  // 920 §8.0-D B5 remap: suspend() no longer sends adapter.suspend (E9 zero-message suspend,
  // fanHost.ts L1800-1810); the single HC Close owner is the Host/native F4 path.
  assert(enableThenSleep.state === 'suspended' &&
    enableThenSleepAdapter.calls.join(',') === 'handshake,open,open-events,acquire,enable',
  'enable followed immediately by sleep must serialize into one HC Close boundary owned by the Host');
  await enableThenSleep.close();
  assert(enableThenSleepAdapter.calls.slice(-2).join(',') === 'close,shutdown',
    'closing a suspended Host must still require authenticated Host close/shutdown');

  // The opposite ordering is more important: after sleep has been admitted,
  // an already queued UI write must not open HC or acquire a lease.
  const sleepThenEnableAdapter = new FakeAdapter();
  const sleepThenEnable = newFanLifecycle({ enabled: true, adapter: sleepThenEnableAdapter, launcher: new FakeLauncher(), heartbeatIntervalMs: 0 });
  await sleepThenEnable.start();
  sleepThenEnable.setPowerGeneration(1);
  const sleepBeforeEnable = sleepThenEnable.suspend();
  const enableAfterSleep = sleepThenEnable.apply([{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 20 }, { tempC: 70, dutyPercent: 60 }, { tempC: 100, dutyPercent: 100 }]);
  await sleepBeforeEnable;
  let enableAfterSleepRejected = false;
  try { await enableAfterSleep; } catch { enableAfterSleepRejected = true; }
  // 920 §8.0-D B5 remap: suspend() sends no adapter message now, so the sequence is handshake-only.
  // R2/G7（FAN-926R §4.1/§3.2）**因本裁决改要求**：睡眠窗内允许**只读** `/api/state` 准入探测
  // （这正是"只读等待"的定义），因此 `calls` 不再恒等于 handshake。断言意图不变且更强的部分
  // 保留：睡眠已准入后，排队中的 UI 写入**不得** Open HC、不得 acquire 租约、不得写曲线。
  assert(enableAfterSleepRejected && sleepThenEnable.state === 'suspended' &&
    sleepThenEnableAdapter.calls.filter((call) => call === 'open' || call === 'open-events').length === 0 &&
    sleepThenEnableAdapter.calls.filter((call) => call === 'acquire' || call === 'enable').length === 0 &&
    sleepThenEnableAdapter.stateTimeouts.every((timeout) => timeout === undefined || timeout <= 500),
  `sleep admitted before enable must block HC Open, lease acquisition and curve writes (calls=${sleepThenEnableAdapter.calls.join(',')})`);
  await sleepThenEnable.close();

  // Application shutdown cannot leapfrog an active write either. It is
  // queued behind it and then performs the HC Close boundary once.
  const enableThenCloseAdapter = new FakeAdapter();
  const enableThenCloseLauncher = new FakeLauncher();
  const enableThenClose = newFanLifecycle({ enabled: true, adapter: enableThenCloseAdapter, launcher: enableThenCloseLauncher, heartbeatIntervalMs: 0 });
  await enableThenClose.start();
  const enableBeforeClose = enableThenClose.apply([{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 20 }, { tempC: 70, dutyPercent: 60 }, { tempC: 100, dutyPercent: 100 }]);
  const closeAfterEnable = enableThenClose.close();
  await Promise.all([enableBeforeClose, closeAfterEnable]);
  assert(enableThenClose.state === 'stopped' &&
    enableThenCloseAdapter.calls.join(',') === 'handshake,open,open-events,acquire,enable,close,shutdown' &&
    enableThenCloseLauncher.calls.join(',') === 'start,stop',
  'enable followed immediately by exit must use one HC Close before stopping the Host');

  // A Host may still be unwinding its HC virtual Close. The frontend must
  // observe the pending marker and wait for remote completion; it must never
  // issue a second close, shutdown, or terminate on that first response.
  const pendingCloseAdapter = new FakeAdapter();
  const pendingCloseLauncher = new FakeLauncher();
  pendingCloseAdapter.closePendingOnce = true;
  const pendingClose = newFanLifecycle({ enabled: true, adapter: pendingCloseAdapter, launcher: pendingCloseLauncher, heartbeatIntervalMs: 0 });
  await pendingClose.start();
  await pendingClose.apply([{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 20 }, { tempC: 70, dutyPercent: 60 }, { tempC: 100, dutyPercent: 100 }]);
  await pendingClose.close();
  assert(pendingClose.state === 'stopped' && pendingCloseLauncher.calls.join(',') === 'start,stop' &&
    pendingCloseAdapter.calls.includes('state') && pendingCloseAdapter.calls.filter((call) => call === 'close').length === 1,
  'HC_CLOSE_PENDING must wait for remote cleanup without issuing a second close before shutdown/launcher stop');

  // A suspend transport failure must retry restore/recovery and then retry
  // the suspend endpoint; it must not leave the curve active across sleep.
  // 920 §8.0-D B5 remap: suspend() no longer sends adapter.suspend (E9 zero-message suspend,
  // fanHost.ts L1800-1810), so the old "retry the suspend endpoint" premise is obsolete.
  // Intent preserved: suspend must reach the suspended state and must not leave the curve active.
  const suspendRetryAdapter = new FakeAdapter();
  suspendRetryAdapter.suspendFailures = 1;
  const suspendRetry = newFanLifecycle({ enabled: true, adapter: suspendRetryAdapter, launcher: new FakeLauncher(), heartbeatIntervalMs: 0 });
  await suspendRetry.start();
  await suspendRetry.applyPreset('balanced');
  suspendRetry.setPowerGeneration(1);
  await suspendRetry.suspend();
  assert(suspendRetry.state === 'suspended' && suspendRetryAdapter.calls.filter((call) => call === 'suspend').length === 0,
    `suspend must reach the suspended state without sending any adapter message; the Host owns the HC Close (calls=${suspendRetryAdapter.calls.join(',')})`);
  suspendRetry.observePowerBoundary('resuming', 1);
  suspendRetry.observePowerBoundary('resume-ready', 1);
  await suspendRetry.resume();
  await suspendRetry.close();

  // A transient HC write failure may retry once after OEM restore. This is
  // distinct from a known external controller conflict below.
  const retryAdapter = new FakeAdapter();
  retryAdapter.enableFailures = 1;
  const retryLauncher = new FakeLauncher();
  const retry = newFanLifecycle({ enabled: true, adapter: retryAdapter, launcher: retryLauncher, heartbeatIntervalMs: 0 });
  await retry.start();
  await retry.apply([{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 20 }, { tempC: 60, dutyPercent: 45 }, { tempC: 100, dutyPercent: 90 }]);
  assert(retry.state === 'ready' && retryAdapter.calls.filter((call) => call === 'enable').length === 2,
    'transient write failure must restore and retry the same curve once');
  await retry.applyPreset('balanced');
  assert(retry.state === 'ready', 'control must remain usable after transient recovery');
  await retry.close();

  // A real Host closes its HC device session when Enable fails after touching
  // the route. The frontend must adopt the returned open/open-events=false
  // flags and recreate the exact HC Open -> OpenEvents pair on retry.
  const remoteCloseAdapter = new FakeAdapter();
  remoteCloseAdapter.remoteTelemetry = true;
  remoteCloseAdapter.closeSessionOnEnableFailure = true;
  remoteCloseAdapter.enableFailures = 1;
  const remoteClose = newFanLifecycle({ enabled: true, adapter: remoteCloseAdapter, launcher: new FakeLauncher(), heartbeatIntervalMs: 0 });
  await remoteClose.start();
  await remoteClose.apply([{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 20 }, { tempC: 70, dutyPercent: 60 }, { tempC: 100, dutyPercent: 100 }]);
  assert(remoteClose.state === 'ready' && remoteCloseAdapter.calls.filter((call) => call === 'open').length === 2 &&
    remoteCloseAdapter.calls.filter((call) => call === 'open-events').length === 2,
  'a Host-side failed Enable that closed HC must be reopened before the next curve write');
  await remoteClose.close();

  // HC may complete the virtual Close + DeviceManager.Stop boundary while a
  // failed write is being reported, without a generic Hardware callback. That
  // lifecycle evidence is enough for observer-only recovery; historical
  // HardwareWritesObserved must not lock the next explicit retry.
  const closedBoundaryAdapter = new FakeAdapter();
  closedBoundaryAdapter.remoteTelemetry = true;
  closedBoundaryAdapter.closeSessionOnEnableFailure = true;
  closedBoundaryAdapter.closeBoundaryWithoutHardwareCallbackOnEnableFailure = true;
  closedBoundaryAdapter.enableFailures = 1;
  const closedBoundary = newFanLifecycle({ enabled: true, adapter: closedBoundaryAdapter, launcher: new FakeLauncher(), heartbeatIntervalMs: 0 });
  await closedBoundary.start();
  await closedBoundary.apply([{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 20 }, { tempC: 70, dutyPercent: 60 }, { tempC: 100, dutyPercent: 100 }]);
  assert(closedBoundary.state === 'ready' && closedBoundaryAdapter.calls.filter((call) => call === 'open').length === 2 &&
    closedBoundaryAdapter.calls.filter((call) => call === 'open-events').length === 2 &&
    !closedBoundaryAdapter.calls.includes('close'),
  'a completed HC Close without Hardware callback must be accepted by recovery without a duplicate Close');
  await closedBoundary.close();

  // A known route conflict is a third-party/OEM controller ownership signal,
  // not a reason to retry and race it.
  // 920 §8.0-D B5 remap: the old assertion required `state === 'conflict-locked'`
  // plus a frontend `restore,release` on the failed write. Both are E9 deletions
  // (`'conflict-locked'` has no assignment anywhere in fanHost.ts; the frontend
  // auto-recovery was replaced by "keep current state + throw", fanHost.ts L1574-1577).
  // Intent preserved: a conflict must never be retried or raced (exactly one write
  // attempt), the resident Host must stay reachable, and OEM handback must happen on
  // the explicit path before the Host is closed.
  const initialConflictAdapter = new FakeAdapter();
  initialConflictAdapter.enableFailures = 1;
  initialConflictAdapter.enableFailureMessage = 'FAN_ROUTE_CONFLICT: external fan controller owns the route';
  const initialConflictLauncher = new FakeLauncher();
  const initialConflict = newFanLifecycle({ enabled: true, adapter: initialConflictAdapter, launcher: initialConflictLauncher, heartbeatIntervalMs: 0 });
  await initialConflict.start();
  let initialConflictRejected = false;
  try {
    await initialConflict.apply([{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 20 }, { tempC: 60, dutyPercent: 45 }, { tempC: 100, dutyPercent: 90 }]);
  } catch { initialConflictRejected = true; }
  assert(initialConflictRejected && initialConflictAdapter.calls.filter((call) => call === 'enable').length === 1 &&
    !initialConflictAdapter.calls.includes('restore') && !initialConflictAdapter.calls.includes('release'),
  'known external conflict must fail the first write without retrying or a frontend auto-restore');
  await initialConflict.disable();
  assert(initialConflict.state === 'awaiting-control' &&
    initialConflictAdapter.calls.slice(-3).join(',') === 'restore,release,state',
  'explicit disable after a conflict must restore OEM and release the lease before returning to awaiting-control');
  await initialConflict.close();
  assert(initialConflict.state === 'stopped' && initialConflictAdapter.calls.slice(-2).join(',') === 'close,shutdown' &&
    initialConflictLauncher.calls.join(',') === 'start,stop',
  'conflict teardown must close the resident Host only after OEM restore confirmation');

  // Simulate another controller taking over after YeMan already enabled a
  // curve. The failed heartbeat is the observable boundary.
  // 920 §8.0-D B5 remap: the old assertion required `conflict-locked` plus a
  // frontend `heartbeat,restore,release`. Both are E9 deletions. The surviving
  // mechanism is 批85 F7-a (2026-09-12 user-authorised, fanHost.ts L1747-1775):
  // one explicit LEASE_INVALID self-heal — reacquire + rewrite, never a loop and
  // never a lock. Intent preserved: a failed heartbeat must not silently drop
  // ownership (the curve stays written) and must not touch OEM/Close.
  const midTakeoverAdapter = new FakeAdapter();
  const midTakeoverLauncher = new FakeLauncher();
  const midTakeover = newFanLifecycle({ enabled: true, adapter: midTakeoverAdapter, launcher: midTakeoverLauncher, heartbeatIntervalMs: 0 });
  await midTakeover.start();
  await midTakeover.apply([{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 20 }, { tempC: 60, dutyPercent: 45 }, { tempC: 100, dutyPercent: 90 }]);
  midTakeoverAdapter.heartbeatFailures = 1;
  midTakeoverAdapter.heartbeatFailureError = new FanApiError('LEASE_INVALID', 409, 'LEASE_INVALID');
  let midTakeoverRejected = false;
  try { await midTakeover.heartbeat(); } catch { midTakeoverRejected = true; }
  // 按顺序断言而不是按尾部切片：F-3 修复后自愈路径会先做一次权威快照读取
  // （heartbeat → state → acquire → enable），切片会随实现细节抖动。
  const midCalls = midTakeoverAdapter.calls;
  const midHeartbeatAt = midCalls.indexOf('heartbeat');
  const midAcquireAt = midCalls.indexOf('acquire', midHeartbeatAt + 1);
  const midEnableAt = midCalls.indexOf('enable', midAcquireAt + 1);
  assert(midTakeoverRejected === false && midTakeover.state === 'ready' &&
    midTakeover.currentLease?.leaseId === 'lease-1' &&
    midHeartbeatAt >= 0 && midAcquireAt > midHeartbeatAt && midEnableAt > midAcquireAt,
  'an explicit invalid lease heartbeat must self-heal by reacquiring and rewriting the active curve');
  assert(!midTakeoverAdapter.calls.includes('restore') && !midTakeoverAdapter.calls.includes('release') &&
    !midTakeoverAdapter.calls.includes('close'),
  'lease self-heal must not restore/release/close the resident HC session');
  await midTakeover.close();
  assert(midTakeover.state === 'stopped' && midTakeoverAdapter.calls.slice(-2).join(',') === 'close,shutdown' &&
    midTakeoverLauncher.calls.join(',') === 'start,stop',
  'mid-session takeover close must complete a confirmed Host shutdown');

  {
    const adapter = new FakeAdapter();
    const renewed: string[] = [];
    const submissions: { id?: string; nodes: string }[] = [];
    const originalEnable = adapter.enable.bind(adapter);
    adapter.enable = async (nodes, id?: string) => {
      submissions.push({ id, nodes: JSON.stringify(nodes) });
      return originalEnable(nodes);
    };
    const originalBeat = adapter.heartbeat.bind(adapter);
    adapter.heartbeat = async id => { renewed.push(id); return originalBeat(id); };
    const lifecycle = newFanLifecycle({ enabled: true, adapter, launcher: new FakeLauncher(), heartbeatIntervalMs: 5000 });
    const originalInterval = globalThis.setInterval;
    const originalClear = globalThis.clearInterval;
    const timers = new Map<number, () => void>();
    let key = -100;
    globalThis.setInterval = ((fn: () => void, ms: number, ...args: unknown[]) => {
      if (ms !== 5000) return originalInterval(fn, ms, ...args);
      timers.set(--key, fn);
      return key;
    }) as typeof setInterval;
    globalThis.clearInterval = ((id: number) => {
      if (!timers.delete(id)) originalClear(id);
    }) as typeof clearInterval;
    const tick = async () => {
      assert(timers.size === 1, 'expected a single automatic renewal owner');
      [...timers.values()][0]();
      await (lifecycle as unknown as {timerHeartbeatPending: Promise<void>}).timerHeartbeatPending;
    };
    try {
      await lifecycle.start();
      await lifecycle.apply([{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 20 },
        { tempC: 60, dutyPercent: 45 }, { tempC: 100, dutyPercent: 90 }]);
      const at = adapter.calls.length;
      const retiredTick = [...timers.values()][0];
      adapter.heartbeatFailures = 1;
      adapter.heartbeatFailureError = new FanApiError('deferred', 409, 'FAN_PUBLIC_POWER_SUPERSEDED');
      await tick();
      assert(lifecycle.currentLease?.leaseId === 'lease-1' && !adapter.calls.slice(at).includes('enable'),
        'unconfirmed grant must not replay or discard the issued lease');
      adapter.lease = { leaseId: 'fresh-lease-2', generation: 2 };
      adapter.heartbeatFailures = 1;
      adapter.heartbeatFailureError = new FanApiError('expired', 409, 'LEASE_INVALID');
      await tick();
      assert(timers.size === 1 && ![...timers.values()].includes(retiredTick),
        'lease replacement must install a fresh heartbeat timer');
      retiredTick();
      await (lifecycle as unknown as {timerHeartbeatPending: Promise<void> | null}).timerHeartbeatPending;
      assert(renewed.length === 2, 'late timer callback must not renew the replacement lease');
      await tick();
      assert(renewed.join(',') === 'lease-1,lease-1,fresh-lease-2' && lifecycle.currentLease?.generation === 2 &&
        adapter.calls.slice(at).filter(c => ['acquire','enable','restore','release','close'].includes(c)).join(',') === 'acquire,enable',
        'automatic expiry repair must acquire and rewrite once, then renew only the new lease');
      assert(submissions.length === 2 && submissions[0].id === 'lease-1' &&
        submissions[1].id === 'fresh-lease-2' && submissions[1].nodes === submissions[0].nodes,
        'automatic repair must submit the original curve under the new grant');
      await lifecycle.disable();
      assert(submissions.length === 2 && timers.size === 0, 'OFF must retire automatic repair and renewal');
      await lifecycle.close();
      assert(timers.size === 0, 'close must retire the replacement heartbeat');
    } finally {
      globalThis.setInterval = originalInterval;
      globalThis.clearInterval = originalClear;
    }
  }

  // HID removal is owned by the resident Host's one Close/unbind boundary.
  // Once that boundary is observable, the bridge may probe a stable route and
  // replay the acknowledged curve through the canonical Open -> OpenEvents ->
  // lease -> curve order. It must not issue a second restore/release/Close.
  // 920 §8.0-D B5：**本场景保留原断言，不得改写**。临时探针实测（2026-09-20）
  // 现行增量只有 `heartbeat,acquire,enable`——Host 已把会话关到 AwaitingControl
  // （openCalled=false）而前端 `opened` 标志未回灌，重写直接落在已关闭会话上。
  // 这与 F-3 同源（syncRemoteSessionState 只在成功响应路径调用），是**真实缺口**，
  // 改写它等于把缺口写成期望行为。详见 VALIDATION §4.4 / §4.5。
  // A declared external owner is a different contract from an expired lease.
  // Stop this automatic owner; after the conflict clears, one manual apply remains reachable.
  const conflictAdapter = new FakeAdapter();
  const conflictLauncher = new FakeLauncher();
  const conflictLife = newFanLifecycle({ enabled: true, adapter: conflictAdapter, launcher: conflictLauncher, heartbeatIntervalMs: 0 });
  const conflictCurve = [{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 20 }, { tempC: 60, dutyPercent: 45 }, { tempC: 100, dutyPercent: 90 }];
  await conflictLife.start();
  await conflictLife.apply(conflictCurve);
  const conflictError = new FanApiError('FAN_ROUTE_CONFLICT: external owner', 409, 'FAN_ROUTE_CONFLICT');
  conflictAdapter.heartbeatFailures = 1;
  conflictAdapter.heartbeatFailureError = conflictError;
  const beforeConflict = conflictAdapter.calls.length;
  let actualConflict: unknown;
  try { await conflictLife.heartbeat(); } catch (error) { actualConflict = error; }
  assert(actualConflict === conflictError && conflictAdapter.calls.slice(beforeConflict).join(',') === 'heartbeat',
    'declared external owner conflict must remain a refusal without acquire, restore, Close or curve replay');
  assert(conflictLife.hasControlIntent, 'external refusal must retain the current user intent');
  conflictAdapter.heartbeatFailures = 0;
  conflictAdapter.heartbeatFailureError = null;
  await conflictLife.apply(conflictCurve);
  assert(conflictLife.state === 'ready' && conflictLauncher.calls.join(',') === 'start',
    'after the declared conflict clears, one new manual apply must work without launching a second Host');
  await conflictLife.close();
  const hidRemovalAdapter = new FakeAdapter();
  const hidRemoval = newFanLifecycle({ enabled: true, adapter: hidRemovalAdapter, launcher: new FakeLauncher(), heartbeatIntervalMs: 0 });
  await hidRemoval.start();
  const hidCurve = [{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 20 }, { tempC: 60, dutyPercent: 45 }, { tempC: 100, dutyPercent: 90 }];
  await hidRemoval.apply(hidCurve);
  hidRemovalAdapter.routeLossClosesHost = true;
  hidRemovalAdapter.heartbeatFailures = 1;
  hidRemovalAdapter.heartbeatFailureMessage = 'HC_SESSION_UNAVAILABLE: hc-device-is-open-false';
  const beforeHidRecovery = hidRemovalAdapter.calls.length;
  const recoveredLease = await hidRemoval.heartbeat();
  const hidRecoveryCalls = hidRemovalAdapter.calls.slice(beforeHidRecovery);
  const openAt = hidRecoveryCalls.indexOf('open');
  const eventsAt = hidRecoveryCalls.indexOf('open-events');
  const acquireAt = hidRecoveryCalls.indexOf('acquire');
  const enableAt = hidRecoveryCalls.indexOf('enable');
  assert(hidRemoval.state === 'ready' && recoveredLease.leaseId === 'lease-1' && hidRemoval.currentLease?.leaseId === 'lease-1' &&
    openAt >= 0 && eventsAt > openAt && acquireAt > eventsAt && enableAt > acquireAt &&
    !hidRecoveryCalls.includes('restore') && !hidRecoveryCalls.includes('release') && !hidRecoveryCalls.includes('close'),
  `HID route loss did not preserve the single Close owner/rebuild order: ${hidRecoveryCalls.join(',')}`);
  await hidRemoval.close();

  // Open() can touch EC and still reject.
  // 920 §8.0-D B5 remap（本轮，F-3 修复后）：旧断言要求**前端**在自动重试前先
  // restore OEM。读真实 Host 后确认该责任已不在前端——Program.cs L6146-6162：
  // Open 失败时若 `IsOpen || OpenAttempted` 则 Host 自己走
  // RecoverAfterHardwareFailure（RestoreHardware(close:true) → 清 OpenCalled/
  // OpenEventsCalled），否则 Host 自己清两个会话标志并把状态置 AwaitingControl。
  // 前端的职责因此是：采纳 Host 报告的“会话已关闭”，让那次重试**重新建立**
  // Open/OpenEvents，而不是写进半开会话。这里同时打开替身的会话遥测
  // （真实 /api/state 始终返回这两个字段）。
  const openFailureAdapter = new FakeAdapter();
  openFailureAdapter.remoteTelemetry = true;
  openFailureAdapter.openFailures = 1;
  const openFailure = newFanLifecycle({ enabled: true, adapter: openFailureAdapter, launcher: new FakeLauncher(), heartbeatIntervalMs: 0 });
  await openFailure.start();
  await openFailure.apply([{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 20 }, { tempC: 60, dutyPercent: 45 }, { tempC: 100, dutyPercent: 90 }]);
  assert(openFailure.state === 'ready' &&
    openFailureAdapter.calls.filter((call) => call === 'open').length === 2 &&
    openFailureAdapter.calls.filter((call) => call === 'open-events').length === 1 &&
    !openFailureAdapter.calls.includes('restore'),
  'a partial Open failure must make the retry re-establish Open/OpenEvents instead of writing into a half-open session');
  await openFailure.applyPreset('soft');
  await openFailure.close();

  // OpenEvents is a separate HC boundary; its failure must not leave a
  // half-subscribed session behind.
  // 920 §8.0-D B5 remap: the old assertion required a frontend `restore` before
  // the retry (deleted in E9). The surviving mechanism is to retry the
  // subscription itself — `this.eventsOpened = true` is assigned *after* the
  // await (fanHost.ts L1623-1627), so a failed OpenEvents leaves no false
  // "subscribed" flag and the retry re-issues it on the same Open session.
  // Probe (2026-09-20): open=1, open-events=2, no restore, no close, state=ready.
  const eventsFailureAdapter = new FakeAdapter();
  eventsFailureAdapter.openEventsFailures = 1;
  const eventsFailure = newFanLifecycle({ enabled: true, adapter: eventsFailureAdapter, launcher: new FakeLauncher(), heartbeatIntervalMs: 0 });
  await eventsFailure.start();
  await eventsFailure.applyPreset('balanced');
  assert(eventsFailure.state === 'ready' &&
    eventsFailureAdapter.calls.filter((call) => call === 'open').length === 1 &&
    eventsFailureAdapter.calls.filter((call) => call === 'open-events').length === 2 &&
    !eventsFailureAdapter.calls.includes('restore') && !eventsFailureAdapter.calls.includes('close'),
  'an OpenEvents failure must retry the subscription on the same Open session without a duplicate Open or OEM restore');
  await eventsFailure.applyPreset('balanced');
  await eventsFailure.close();

  // 920 §8.0-D B5：**本场景保留原断言，不得改写**（F-3 同类）。探针实测
  // （2026-09-20）：open=1、open-events=2——Host 在 OpenEvents 失败时已关闭
  // HC 会话，前端 `opened` 未回灌 ⇒ 重试没有重建 Open/OpenEvents 对。
  // 详见 VALIDATION §4.4 / §4.5。
  const remoteEventsCloseAdapter = new FakeAdapter();
  remoteEventsCloseAdapter.remoteTelemetry = true;
  remoteEventsCloseAdapter.closeSessionOnOpenEventsFailure = true;
  remoteEventsCloseAdapter.openEventsFailures = 1;
  const remoteEventsClose = newFanLifecycle({ enabled: true, adapter: remoteEventsCloseAdapter, launcher: new FakeLauncher(), heartbeatIntervalMs: 0 });
  await remoteEventsClose.start();
  await remoteEventsClose.applyPreset('balanced');
  assert(remoteEventsClose.state === 'ready' && remoteEventsCloseAdapter.calls.filter((call) => call === 'open').length === 2 &&
    remoteEventsCloseAdapter.calls.filter((call) => call === 'open-events').length === 2,
  'a Host-side failed OpenEvents that closed HC must be reopened before retry');
  await remoteEventsClose.close();

  // Startup handshake is retried at most once, but never skips the Gate or
  // opens hardware during the transient failure window.
  // 920 §8.0-D B5 remap: the old assertion demanded three bounded attempts
  // (deleted in E9). The surviving mechanism (fanHost.ts startInternal) is a
  // single token-rebind retry, and only for adapters that expose
  // setSessionToken; otherwise the failure is surfaced immediately.
  // Probe (2026-09-20): plain adapter → 1 handshake, start() rejects.
  const handshakeRetryAdapter = new FakeAdapter();
  handshakeRetryAdapter.handshakeFailures = 2;
  const handshakeRetryLauncher = new FakeLauncher();
  const handshakeRetry = newFanLifecycle({ enabled: true, adapter: handshakeRetryAdapter, launcher: handshakeRetryLauncher, heartbeatIntervalMs: 0 });
  let handshakeRetryRejected = false;
  try { await handshakeRetry.start(); } catch { handshakeRetryRejected = true; }
  assert(handshakeRetryRejected && handshakeRetryAdapter.calls.filter((call) => call === 'handshake').length === 1 &&
    !handshakeRetryAdapter.calls.includes('open') && !handshakeRetryAdapter.calls.includes('open-events'),
  'a startup handshake failure without token rebind must fail fast without opening hardware');
  await handshakeRetry.close();

  const rebindAdapter = new TokenRebindAdapter();
  rebindAdapter.handshakeFailures = 1;
  const rebind = newFanLifecycle({ enabled: true, adapter: rebindAdapter, launcher: new FakeLauncher(), heartbeatIntervalMs: 0 });
  const rebindGate = await rebind.start();
  assert(rebindGate.allowed && rebindAdapter.calls.filter((call) => call === 'handshake').length === 2 &&
    rebindAdapter.tokenRebinds.length >= 1 && !rebindAdapter.calls.includes('open'),
  'a token-capable adapter may retry the startup handshake exactly once and must never open hardware during the transient window');
  await rebind.close();

  // A transient write failure must be retried on the resident Host.
  // 920 §8.0-D B5 remap: the old assertion required the frontend to stop and
  // restart the Host process (`start,stop,start`) via an independent close
  // fallback after restore/release failed. That fallback was deleted in E9
  // (fanHost.ts L1876-1877: keep current state + throw; no
  // waitForHostRecovery/finalizeConfirmedClose). Intent preserved: exactly one
  // bounded retry, on the resident Host, with no OEM restore.
  // Probe (2026-09-20): launcher stays `start`, enable ×2, no restore.
  const fallbackAdapter = new FakeAdapter();
  fallbackAdapter.enableFailures = 1;
  // Retained deliberately: a Host whose restore always fails must never be asked
  // to restore on this path.
  fallbackAdapter.restoreFailures = 3;
  const fallbackLauncher = new FakeLauncher();
  const fallback = newFanLifecycle({ enabled: true, adapter: fallbackAdapter, launcher: fallbackLauncher, heartbeatIntervalMs: 0 });
  await fallback.start();
  await fallback.apply([{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 20 }, { tempC: 60, dutyPercent: 45 }, { tempC: 100, dutyPercent: 90 }]);
  assert(fallback.state === 'ready' && fallbackLauncher.calls.join(',') === 'start' &&
    fallbackAdapter.calls.filter((call) => call === 'enable').length === 2 &&
    !fallbackAdapter.calls.includes('restore'),
  'a transient write failure must retry once on the resident Host without restarting it or restoring OEM');
  await fallback.close();
  assert(fallbackLauncher.calls.join(',') === 'start,stop', 'the resident Host must be stopped exactly once by close');

  // Disable itself is already a restore boundary. If that one HC profile call
  // fails, the failure must be surfaced without a duplicate restore and without
  // an automatic Close.
  // 920 §8.0-D B5 remap: the old assertion required the frontend to poll Host
  // recovery and adopt an `AwaitingControl` snapshot (deleted in E9, fanHost.ts
  // L1712-1714: keep current state + throw; no waitForHostRecovery/adoptRecoveredHost).
  // Intent preserved: exactly one restore attempt, no duplicate restore, no
  // automatic Close, and the resident Host must still be closable afterwards.
  // Probe (2026-09-20): disable throws, restore ×1, no close, state unchanged.
  const disableRecoveryAdapter = new FakeAdapter();
  disableRecoveryAdapter.restoreFailures = 1;
  disableRecoveryAdapter.recoveryStateAfterRestoreFailure = 'AwaitingControl';
  const disableRecovery = newFanLifecycle({ enabled: true, adapter: disableRecoveryAdapter, launcher: new FakeLauncher(), heartbeatIntervalMs: 0 });
  await disableRecovery.start();
  await disableRecovery.applyPreset('balanced');
  let disableRecoveryRejected = false;
  try { await disableRecovery.disable(); } catch { disableRecoveryRejected = true; }
  assert(disableRecoveryRejected &&
    disableRecoveryAdapter.calls.filter((call) => call === 'restore').length === 1 &&
    !disableRecoveryAdapter.calls.includes('close'),
  'a failed disable restore must surface the error with no duplicate restore and no automatic Close');
  await disableRecovery.close();
  assert(disableRecovery.state === 'stopped' && disableRecoveryAdapter.calls.slice(-2).join(',') === 'close,shutdown',
  'the resident Host must still reach a confirmed close after a failed disable restore');

  // A lost/failed close response must never cause a second frontend Close.
  // The resident Host owns recovery and the frontend may only observe its
  // already-confirmed stopped state before requesting shutdown.
  // 920 §8.0-D B5：**本场景保留原断言，不得改写**。探针实测（2026-09-20）：
  // close 失败后 `closeHostAfterRestore()` 直接抛错（`handshake,close`，无 state
  // 观察、无 shutdown），生命周期停在 awaiting-control；随后 applyPreset 又被
  // 协调器以 `native-resume-ready-not-observed` 拒绝。这正是本场景注释所描述的
  // 期望行为缺失 ⇒ 与 **F-2** 同源的真实缺口（close 路径缺少等待/观察/恢复）。
  // 详见 VALIDATION §4.3 / §4.5。
  const closeRetryAdapter = new FakeAdapter();
  closeRetryAdapter.closeFailures = 1;
  closeRetryAdapter.recoveryStateAfterCloseFailure = 'Stopped';
  const closeRetryLauncher = new FakeLauncher();
  const closeRetry = newFanLifecycle({ enabled: true, adapter: closeRetryAdapter, launcher: closeRetryLauncher, heartbeatIntervalMs: 0 });
  await closeRetry.start();
  await closeRetry.close();
  assert(closeRetry.state === 'stopped', 'Host-owned close recovery must reach stopped');
  assert(closeRetryAdapter.calls.filter((call) => call === 'close').length === 1 &&
    closeRetryAdapter.calls.slice(-3).join(',') === 'close,state,shutdown',
  'close must issue one request, then only observe Host recovery before shutdown');

  // Repeated open after a stopped Host must transparently start/handshake
  // again instead of sending Open() to a dead process.
  await closeRetry.applyPreset('soft');
  assert(closeRetry.state === 'ready' && closeRetryLauncher.calls.join(',') === 'start,stop,start',
    'a stopped Host must be restarted before the next control request');
  await closeRetry.close();

  const presetAdapter = new FakeAdapter();
  const presetLauncher = new FakeLauncher();
  const presetLifecycle = newFanLifecycle({
    enabled: true,
    adapter: presetAdapter,
    launcher: presetLauncher,
    heartbeatIntervalMs: 0,
  });
  await presetLifecycle.start();
  const customPresetNodes = [{ tempC: 0, dutyPercent: 0 }, { tempC: 42, dutyPercent: 22 }, { tempC: 70, dutyPercent: 55 }, { tempC: 100, dutyPercent: 100 }];
  await presetLifecycle.applyPreset('balanced', customPresetNodes);
  assert(presetAdapter.calls.slice(0, 5).join(',') === 'handshake,open,open-events,acquire,preset',
    'preset path must open -> events -> acquire -> preset');
  assert(presetAdapter.lastPresetNodes?.[1]?.tempC === 42 && presetAdapter.lastPresetNodes?.[2]?.dutyPercent === 55,
    'preset path must pass the UI-owned curve nodes to the adapter');
  await presetLifecycle.disable();
  assert(presetLifecycle.state === 'awaiting-control', 'disable must return to awaiting-control');
  assert(presetAdapter.calls.slice(5).join(',') === 'restore,release,state',
    'disable must restore OEM -> release lease before state readback');
  await presetLifecycle.close();
  assert(presetAdapter.calls.slice(-2).join(',') === 'close,shutdown',
    'close must confirm then request Host shutdown');
  assert(presetLauncher.calls.join(',') === 'start,stop', 'preset lifecycle must stop its Host exactly once');

  // Regression for the real ROG lease interruption: the first apply starts in
  // awaiting-control, so its lease renewal must be armed only after the
  // write succeeds. Otherwise the Host expires the lease after 15 seconds
  // and safely returns to OEM despite the UI still showing control enabled.
  const initialHeartbeatAdapter = new FakeAdapter();
  const initialHeartbeatLifecycle = newFanLifecycle({
    enabled: true,
    adapter: initialHeartbeatAdapter,
    launcher: new FakeLauncher(),
    heartbeatIntervalMs: 5,
  });
  await initialHeartbeatLifecycle.start();
  await initialHeartbeatLifecycle.apply([{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 20 }, { tempC: 70, dutyPercent: 45 }, { tempC: 100, dutyPercent: 90 }]);
  await new Promise<void>((resolve) => setTimeout(resolve, 30));
  assert(initialHeartbeatAdapter.calls.includes('heartbeat'),
    'the initial fan apply must arm lease renewal before the Host expiry window');
  await initialHeartbeatLifecycle.close();

  // FAN-927 §4（2026-09-27 用户批准）：**明确修订** 2026-09-12 第七十七批 C-②"每次 mutation
  // 前 heartbeat 预检"。当前实例/代际内经 acquire/adopt 确认的 lease 直接携带写入——普通
  // apply/preset 不再额外花一个往返；Host 的 `Enable → EnsureLeaseFromBody` 写入点授权仍是
  // 权威，周期续租保留。旧断言 `heartbeat-invalid,acquire,preset` 记录的是被修订掉的那次预检。
  const expiringAdapter = new ExpiringLeaseAdapter();
  expiringAdapter.remoteTelemetry = true;
  const expiringLifecycle = newFanLifecycle({
    enabled: true,
    adapter: expiringAdapter,
    launcher: new FakeLauncher(),
    heartbeatIntervalMs: 60_000,
    readNativePowerState: async () => ({ generation: expiringAdapter.powerGeneration, phase: 'ready',
      hardwareWritesAllowed: true, inputReady: true, resumeReady: true, hibernateAvailable: true }),
  });
  await expiringLifecycle.start();
  await expiringLifecycle.apply([{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 20 }, { tempC: 70, dutyPercent: 45 }, { tempC: 100, dutyPercent: 90 }]);
  const afterApplyCalls = expiringAdapter.calls.length;
  await expiringLifecycle.applyPreset('balanced');
  assert(expiringAdapter.calls.slice(afterApplyCalls).join(',') === 'state,preset',
    `同代有效 lease 调节保留一次远端故障探测、仅一次写入、无预检 heartbeat（calls=${expiringAdapter.calls.slice(afterApplyCalls).join(',')}）`);
  // 睡眠必已作废租约 ⇒ 同步丢弃旧 token；唤醒直接 fresh acquire 并重写曲线，
  // 绝不先用明知失效的旧 token 去换一次 LEASE_INVALID。
  expiringAdapter.powerGeneration = 1;
  expiringLifecycle.setPowerGeneration(1);
  await expiringLifecycle.suspend();
  expiringLifecycle.observePowerBoundary('resuming', 1);
  expiringLifecycle.observePowerBoundary('resume-ready', 1);
  const beforeResumeCalls = expiringAdapter.calls.length;
  await expiringLifecycle.resume();
  const resumeCalls = expiringAdapter.calls.slice(beforeResumeCalls).join(',');
  assert(!resumeCalls.includes('heartbeat-invalid') && resumeCalls.includes('acquire') && resumeCalls.includes('enable'),
    `睡眠后必须 0 次旧 token 探测、1 次新申请并重写曲线（calls=${resumeCalls}）`);
  assert(JSON.stringify(expiringAdapter.lastEnabledNodes) === JSON.stringify(expiringAdapter.hostPresetCurve),
    'wake must replay the Host-resolved name-only preset rather than a previously applied curve');
  await expiringLifecycle.close();

  const rejectedAdapter = new FakeAdapter();
  rejectedAdapter.handshakeResult = {
    ok: true,
    supported: true,
    deviceClass: 'HandheldCompanion.Devices.GPDWin5',
    deviceIdentity: { manufacturer: 'GPD', model: 'WRONG' },
  };
  const rejectedLauncher = new FakeLauncher();
  const rejected = newFanLifecycle({
    enabled: true,
    adapter: rejectedAdapter,
    launcher: rejectedLauncher,
    heartbeatIntervalMs: 0,
    savedIdentity: { manufacturer: 'GPD', model: 'G1618-05' },
  });
  // 920 §8.0-D B5 remap: the old assertion required `state === 'conflict-locked'`
  // and a bare `handshake` call list. E9 deleted the lock (fanHost.ts L1449-1458:
  // the device gate denies → safe startup rollback → throw). Intent preserved:
  // an identity mismatch must admit no control at all — no hardware open, no
  // lease — and the started Host must be rolled back.
  // Probe (2026-09-20): start() throws; calls = `handshake,shutdown`; launcher = `start,stop`.
  let rejectedThrew = false;
  try { await rejected.start(); } catch { rejectedThrew = true; }
  assert(rejectedThrew, 'identity mismatch must be rejected instead of admitting control');
  assert(rejectedLauncher.calls.join(',') === 'start,stop', 'the rejected startup retires exactly its own child');
  assert(!rejectedAdapter.calls.includes('open') && !rejectedAdapter.calls.includes('open-events') &&
    !rejectedAdapter.calls.includes('acquire'),
  'identity mismatch must not open hardware or acquire a lease');
  let rejectedApplyThrew = false;
  try {
    await rejected.apply([{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 20 }, { tempC: 100, dutyPercent: 100 }]);
  } catch { rejectedApplyThrew = true; }
  assert(rejectedApplyThrew && !rejectedAdapter.calls.includes('enable'),
    'a rejected identity must keep control unavailable');
  assert(rejectedLauncher.calls.join(',') === 'start,stop,start,stop',
    'each explicit attempt rechecks identity once and retires its own rejected child');
  assert(rejectedAdapter.calls.filter(call => call === 'handshake').length === 2,
    'a later manual request must not inherit a cached refusal');
  rejectedAdapter.handshakeResult = { ...rejectedAdapter.handshakeResult, fanRouteWriteReady: true,
    deviceIdentity: { manufacturer: 'GPD', model: 'G1618-05' } };
  await rejected.apply([{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 20 }, { tempC: 100, dutyPercent: 100 }]);
  assert(rejectedAdapter.calls.filter(call => call === 'enable').length === 1,
    'corrected identity admits the next direct manual request exactly once');
  await rejected.close();

  // HC handshake identity uses long field names; the persisted WMI identity
  // uses short names. A restart/recovery must normalize both representations
  // instead of falsely hiding the already accepted Fan route.
  const aliasAdapter = new FakeAdapter();
  aliasAdapter.handshakeResult = {
    ...aliasAdapter.handshakeResult,
    deviceIdentity: {
      ManufacturerName: 'GPD',
      SystemModel: 'G1618-05',
      ProductName: 'G1618-05',
      Version: '2.20',
    },
  };
  const aliasLifecycle = newFanLifecycle({
    enabled: true,
    adapter: aliasAdapter,
    launcher: new FakeLauncher(),
    heartbeatIntervalMs: 0,
    savedIdentity: { manufacturer: 'GPD', model: 'G1618-05', product: 'G1618-05', bios: '2.20' },
  });
  const aliasGate = await aliasLifecycle.start();
  assert(aliasGate.allowed, 'HC long-form identity must match persisted short-form identity');
  await aliasLifecycle.close();

  // ---------------------------------------------------------------------------
  // FAN-926R U2/U3: on-demand admission. Shell startup must not spawn the Fan
  // Host, run a handshake or touch HC; the inner-page switch is the only
  // trigger, it publishes Starting before the round trip, and it is idempotent.
  // ---------------------------------------------------------------------------
  const dormantAdapter = new FakeAdapter();
  const dormantLauncher = new FakeLauncher();
  const dormant = newFanLifecycle({ enabled: true, adapter: dormantAdapter, launcher: dormantLauncher, heartbeatIntervalMs: 0 });
  assert(dormant.phase === 'stopped' && dormant.state === 'stopped' && dormant.processId === null &&
    dormant.currentLease === null && dormantAdapter.calls.length === 0 && dormantLauncher.calls.length === 0,
  `constructing the lifecycle must not start anything (phase=${dormant.phase}, adapter=${dormantAdapter.calls.join(',')}, launcher=${dormantLauncher.calls.join(',')})`);
  const dormantDisabled = newFanLifecycle({ enabled: false, adapter: new FakeAdapter(), launcher: new FakeLauncher() });
  assert(dormantDisabled.phase === 'disabled', 'a disabled lifecycle must report the disabled phase');

  await dormant.start();
  assert(dormant.phase === 'ready' && dormantLauncher.calls.join(',') === 'start' &&
    dormantAdapter.calls.join(',') === 'handshake',
  `the first start must spawn the Host and stop at the handshake (phase=${dormant.phase}, adapter=${dormantAdapter.calls.join(',')})`);
  await dormant.apply([{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 20 }, { tempC: 70, dutyPercent: 60 }, { tempC: 100, dutyPercent: 100 }]);
  assert(dormant.phase === 'active', 'live write authority must project the active phase');
  await dormant.disable();
  assert(dormant.phase === 'ready', 'disable must fall back to the handshake-only phase');
  dormant.setPowerGeneration(1);
  await dormant.suspend();
  assert(dormant.phase === 'recovering', 'the sleep/rebuild window must project the recovering phase');
  await dormant.close();
  assert(dormant.phase === 'stopped' && dormantLauncher.calls.join(',') === 'start,stop',
    'a closed lifecycle must return to stopped and stop its Host');

  const shellSource = readFileSync('src/App.vue', 'utf8');
  const switchSource = readFileSync('src/views/FanView.vue', 'utf8');
  const powerSource = readFileSync('src/views/PowerView.vue', 'utf8');
  const bootRegion = shellSource.slice(shellSource.indexOf('app-startup-ready'), shellSource.indexOf('void syncMouseModeAtStartup();'));
  assert(bootRegion.length > 0 &&
    !/fanHostLifecycle\.start\(|recordFanHandshake\(|FAN_REAL_HOST_ENABLED/.test(bootRegion),
  'shell startup must not spawn the Fan Host, handshake, or read the real-host switch');
  assert(!/fan-feature:visibility/.test(shellSource),
    'the removed visibility gate must not come back');
  const mountRegion = switchSource.slice(switchSource.indexOf('onMounted(() => {'), switchSource.indexOf('onUnmounted(() => {'));
  assert(mountRegion.includes('adoptOnDemandEntryState()') &&
    !mountRegion.includes('fanHostLifecycle.start') && !mountRegion.includes('ensureSupported'),
  'mounting the fan page must adopt/resume only - never start or handshake');
  assert(/busy(?:\.value)?\s*\|\|\s*connecting(?:\.value)?/.test(switchSource) &&
    switchSource.includes('connecting.value = true;') && switchSource.includes('await nextTick();'),
  'the switch must publish a Starting state and keep its fixed protection lock separate from the handshake');
  // FAN-926R-WAKEUI (user feedback item 1): while the match is in flight the page
  // must use the matching vocabulary, and the switch may only be unpressable
  // DURING that flight - never pre-disabled, because the first click is what
  // starts the match.
  // FAN-926R UX-1 (2026-09-27 user feedback): SUPERSEDES the earlier "匹配中" wording
  // anchor. The first click must now say "启用中…" and the progress line must name the
  // current start stage (bridge `startStage` -> START_STAGE_TEXT), because the real cold
  // start takes ~18 s and a single undifferentiated label reads as "stuck". The intent is
  // preserved: explicit in-flight vocabulary + an actionable pre-start hint.
  assert(switchSource.includes('启用中：正在启动风扇服务…') && switchSource.includes('关闭中：正在交回 OEM 默认转速…') &&
    switchSource.includes('START_STAGE_TEXT') &&
    switchSource.includes('正在启动风扇服务…'),
  'the inner page must name the current stage before and during a start');
  const toggleMarkup = /<button\s+class="control-state control-button fan-toggle"[\s\S]*?(?=<\/button>)/.exec(switchSource)?.[0] ?? '';
  assert(/@click="(?:toggleControl|feedbackOnChange\(\$event, 'switch', !controlEstablished, \(\) => controlEstablished, toggleControl\))"/.test(toggleMarkup),
    'the enable toggle must still be wired to toggleControl');
  const toggleDisabled = /:disabled="([^"]+)"/.exec(toggleMarkup);
  assert(toggleDisabled !== null && toggleDisabled[1].includes('controlSwitchLocked'),
    `the enable toggle must use the fixed protection lock (busy/connecting remain code guards), got ${toggleDisabled === null ? 'no binding' : toggleDisabled[1]}`);
  // FAN-926R-WAKEUI (user feedback item 3): the evidence shows a lost session does
  // NOT come back by itself (resume-recovery-exhausted, retrigger=next-resume-ready),
  // so the promise of a ten second guard recovery must be gone, and the suspend
  // text must not claim a proven OEM restore.
  assert(!switchSource.includes('10 秒守护恢复中') && !switchSource.includes('已进入恢复等待'),
    'the copy must not promise an automatic recovery that cannot happen');
  assert(!switchSource.includes('睡眠前已恢复 OEM 控制') && !switchSource.includes('已交回 OEM 默认转速')
      && switchSource.includes('睡眠中：已保留开启请求') && switchSource.includes('睡眠中：风扇控制未开启'),
    'sleep copy describes retained ON or idle intent, and never claims OEM physical restoration');
  assert(switchSource.includes('请重新打开开关'),
    'the stopped-session copy must state the actionable step');
  // Negative control: re-adding the old boot-time start must be caught by the same rule.
  const mutantBoot = bootRegion.replace('fanDiagnosticLog(', 'await fanHostLifecycle.start(); fanDiagnosticLog(');
  assert(/fanHostLifecycle\.start\(|recordFanHandshake\(|FAN_REAL_HOST_ENABLED/.test(mutantBoot),
    'negative control: a re-added boot-time start must be detected');

  // ---------------------------------------------------------------------------
  // FAN-926R §2.1 / FAN-932 §2.3 (adjudication): the inner-page switch is the only
  // PAGE-ENTRY start trigger. Merely entering the page starts nothing, for every
  // state of the persisted startupDesired.fanControl preference; the preference is
  // not an input to the entry decision at all. FAN-932 only adds a separate App-level
  // boot/wake entry (see the ensureFanAutoStart cases above); page entry stays inert.
  // These cases drive the production chain: the shared entry policy plus the real
  // FanHostLifecycle, not a source grep.
  // ---------------------------------------------------------------------------
  for (const setting of ['unset', 'false', 'true']) {
    const entryAdapter = new FakeAdapter();
    const entryLauncher = new FakeLauncher();
    const entryLifecycle = newFanLifecycle({
      enabled: true, adapter: entryAdapter, launcher: entryLauncher, heartbeatIntervalMs: 0,
    });
    // The page resolves the entry action from the shared policy and then acts.
    const action = resolveFanEntryAction(entryLifecycle.phase);
    if (action === 'adopt-resident-session') await entryLifecycle.getState();
    assert(action === 'idle' && entryLifecycle.phase === 'stopped' &&
      entryLauncher.calls.length === 0 && entryAdapter.calls.length === 0 &&
      entryLifecycle.processId === null && entryLifecycle.currentLease === null,
    `cold start with startupDesired.fanControl=${setting} must not start, handshake, lease or adopt anything (action=${action}, adapter=[${entryAdapter.calls.join(',')}], launcher=[${entryLauncher.calls.join(',')}])`);
  }
  assert(resolveFanEntryAction('ready') === 'adopt-resident-session' &&
    resolveFanEntryAction('active') === 'adopt-resident-session' &&
    resolveFanEntryAction('recovering') === 'adopt-resident-session' &&
    resolveFanEntryAction('failed') === 'adopt-resident-session',
  'a live/recovering session must be adopted read-only, never restarted or re-handshaked');
  const entryRegion = switchSource.slice(switchSource.indexOf('async function adoptOnDemandEntryState()'),
    switchSource.indexOf('onUnmounted(() => {'));
  assert(entryRegion.length > 0 && !entryRegion.includes('startupDesired') &&
    !entryRegion.includes('requestCurveApply') && !entryRegion.includes('fanHostLifecycle.start'),
  'page entry must not read the boot preference and must not be a second start path');

  // The explicit switch-on path is the one that starts and writes; re-entering the
  // page with that live session adopts it instead of starting a second one.
  const switchAdapter = new FakeAdapter();
  const switchLauncher = new FakeLauncher();
  const switchLifecycle = newFanLifecycle({
    enabled: true, adapter: switchAdapter, launcher: switchLauncher, heartbeatIntervalMs: 0,
  });
  assert(resolveFanEntryAction(switchLifecycle.phase) === 'idle' && switchLauncher.calls.length === 0,
    'entering the page before any explicit enable must not start the Host');
  await switchLifecycle.start();
  await switchLifecycle.apply([{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 20 }, { tempC: 70, dutyPercent: 60 }, { tempC: 100, dutyPercent: 100 }]);
  assert(switchLifecycle.phase === 'active' && switchLauncher.calls.join(',') === 'start' &&
    switchAdapter.calls.join(',') === 'handshake,open,open-events,acquire,enable',
  `the explicit switch-on path must be the one that spawns, handshakes and writes (phase=${switchLifecycle.phase}, calls=${switchAdapter.calls.join(',')})`);
  assert(resolveFanEntryAction(switchLifecycle.phase) === 'adopt-resident-session' &&
    switchLauncher.calls.join(',') === 'start' && switchLifecycle.phase === 'active',
  're-entering the page with an active session must adopt it without a second start or handshake');
  await switchLifecycle.close();
  assert(switchLifecycle.phase === 'stopped' && switchLauncher.calls.join(',') === 'start,stop',
    'the explicitly enabled session must also converge on close');

  // FAN-932: find the operable setting by its real model binding; the
  // startup page's short label and the fan page's longer label can differ.
  const powerRows = powerSource.match(/<Toggle\b[^>]*\s(?:v-model|:model-value)="fanControlOnBoot"[^>]*\/>/g) ?? [];
  assert(powerRows.length === 1, 'the startup page must render exactly one bound boot/wake fan row');
  const powerRow = powerRows[0];
  const fanBootBinding = powerRow.includes('v-model="fanControlOnBoot"') || powerRow.includes(':model-value="fanControlOnBoot"');
  const fanBootCopy = /\bdescription="([^"]+)"/.exec(powerRow)?.[1];
  const startupSwitch = /const startupSwitch\s*=\s*\{([\s\S]*?)\n\};/.exec(powerSource)?.[1] ?? '';
  assert(fanBootBinding && powerRow.includes(':commit="startupSwitch.fan"') &&
    /\bfan:\s*ownStartupSwitch\(onFanControlBootToggle\)/.test(startupSwitch) &&
    !powerRow.includes(':disabled="true"') &&
    (fanBootCopy === '\u6839\u636e\u9002\u914d\u673a\u578b\u81ea\u52a8\u542f\u52a8\u98ce\u6247' ||
      fanBootCopy === '\u5f00\u673a\u5e94\u7528\u98ce\u6247\u6321\u4f4d\u5e76\u542f\u52a8'),
  'the boot/wake fan row must be an operable bound switch with the startup description');

  // FAN-932 §2.1: boot and wake share one serialized, generation-deduped entry.
  const autoStartStart = shellSource.indexOf('function ensureFanAutoStart(');
  const autoStartEnd = shellSource.indexOf('const router = useRouter();', autoStartStart);
  assert(autoStartStart >= 0 && autoStartEnd > autoStartStart,
    'the single shared auto-start orchestration entry must exist');
  const autoStartBody = shellSource.slice(autoStartStart, autoStartEnd);
  const autoStartOrderIsSafe = (body: string) => {
    const start = body.indexOf('fanHostLifecycle.start(');
    const apply = body.indexOf('fanHostLifecycle.apply(');
    const source = ts.createSourceFile('fanAutoStart.ts', body, ts.ScriptTarget.Latest, true);
    const deniesBeforeApply = (node: import('typescript').Node): boolean => {
      if (ts.isIfStatement(node) && node.getStart(source) > start && node.end < apply &&
          node.expression.getText(source).replace(/\s/g, '') === '!gate.allowed||!gate.writeReady' &&
          ts.isBlock(node.thenStatement) && node.thenStatement.statements.some(ts.isReturnStatement)) return true;
      return ts.forEachChild(node, child => deniesBeforeApply(child) || undefined) === true;
    };
    return start >= 0 && apply > start && deniesBeforeApply(source);
  };
  assert(autoStartBody.includes('fanHostLifecycle.hasControlIntent') &&
    autoStartBody.includes("readSettingsSection<{ fanControl?: boolean }>('startupDesired', { retryTransientRead: true })") &&
    autoStartBody.includes('startup.fanControl !== true') &&
    autoStartBody.includes('fanHostLifecycle.start(') &&
    autoStartBody.includes('gate.allowed') && autoStartBody.includes('gate.writeReady') &&
    autoStartBody.includes('getFanPresetCurve(') && autoStartBody.includes('fanHostLifecycle.apply('),
  'the shared entry must read the preference, defer to an existing intent, gate on allowed+writeReady and apply the saved curve');
  assert(autoStartOrderIsSafe(autoStartBody),
  'the shared entry must start, then gate on writeReady, then apply (never apply before admission)');
  // Negative control: an apply issued before the admission gate must be rejected.
  const mutantAutoStart = autoStartBody.replace(
    'const gate = await runWakeStep(',
    'await fanHostLifecycle.apply(getFanPresetCurve(getFanFeatureSettings().preset)); const gate = await runWakeStep(');
  assert(mutantAutoStart !== autoStartBody && !autoStartOrderIsSafe(mutantAutoStart),
    'negative control: an apply issued before the admission gate must be detected');
  assert(shellSource.includes("ensureFanAutoStart('boot')") &&
    shellSource.includes("ensureFanAutoStart('resume', resumeGeneration)"),
  'boot and wake must both drive the single shared auto-start entry');
  // Boot must wait for the renderer reattach decision before it may auto-start.
  const reattachHook = shellSource.indexOf('const fanReattach = fanHostLifecycle.reattachAfterRendererRestart()');
  const reattachAwait = shellSource.indexOf('await fanReattach;', reattachHook);
  const bootCall = shellSource.indexOf("ensureFanAutoStart('boot')");
  assert(reattachHook >= 0 && reattachAwait > reattachHook && bootCall > reattachAwait &&
    (shellSource.match(/ensureFanAutoStart\('boot'\)/g) ?? []).length === 1,
  'the boot auto-start must run only after the renderer reattach decision resolves');
  // Wake must sequence resume() before the auto-start (never two concurrent writes).
  const wakeStart = shellSource.indexOf('function onFanResumeReady(');
  const wakeEnd = shellSource.indexOf('function onPowerResumed(', wakeStart);
  const wakeBody = shellSource.slice(wakeStart, wakeEnd);
  const wakeAdmission = wakeBody.indexOf('fanHostLifecycle.resumeAfterNativeReady(resumeGeneration, committedWake).catch((error) => {');
  const wakeResult = wakeBody.indexOf('}).then((resumeOk) => {', wakeAdmission);
  const wakeFailure = wakeBody.slice(wakeAdmission, wakeResult);
  assert(wakeStart >= 0 && wakeEnd > wakeStart &&
    (shellSource.match(/ensureFanAutoStart\('resume', resumeGeneration\)/g) ?? []).length === 1 &&
    wakeAdmission >= 0 && wakeResult > wakeAdmission &&
    /if \(!stillCurrent\(\) \|\| fanHostLifecycle\.coordinatorSnapshot\.wakeReadyGeneration === resumeGeneration\) \{\s*request\.nativeReadyInFlight = false;\s*throw error;\s*\}\s*reportFailure\(error\);\s*return false;\s*$/.test(wakeFailure) &&
    /^\}\)\.then\(\(resumeOk\) => \{\s*request\.nativeReadyInFlight = false;\s*if \(!stillCurrent\(\)\) return;\s*if \(resumeOk\) \{[^}]*if \(fanHostLifecycle\.hasControlIntent\) return;\s*return ensureFanAutoStart\('resume', resumeGeneration\);/.test(wakeBody.slice(wakeResult)),
  'wake must complete resume() before it may auto-start');

  // FAN-932 §2.1(3): an already-established intent reports itself, which is what
  // makes the shared entry a no-op instead of a second, curve-overwriting write.
  {
    const intentAdapter = new FakeAdapter();
    const intentLifecycle = newFanLifecycle({
      enabled: true, adapter: intentAdapter, launcher: new FakeLauncher(), heartbeatIntervalMs: 0,
    });
    assert(intentLifecycle.hasControlIntent === false, 'a fresh lifecycle must report no control intent');
    await intentLifecycle.start();
    assert(intentLifecycle.hasControlIntent === false, 'a handshake-only session is not yet a control intent');
    await intentLifecycle.apply([{ tempC: 0, dutyPercent: 0 }, { tempC: 100, dutyPercent: 100 }]);
    assert(intentLifecycle.hasControlIntent === true, 'applying a curve must register an active control intent');
    await intentLifecycle.close();
    assert(intentLifecycle.hasControlIntent === false, 'closing the session must clear the active control intent');
  }

  // ---------------------------------------------------------------------------
  // FAN-927（2026-09-27 用户批准）§3/§5 承重验证
  // ---------------------------------------------------------------------------
  // B 组：**从未开启**就该 NoWork —— 零 Fan HTTP、零进程枚举、零 Host 启动、零等待任务。
  {
    const noIntentAdapter = new FakeAdapter();
    const noIntentLauncher = new FakeLauncher();
    const noIntent = new FanHostLifecycle({
      enabled: true,
      adapter: noIntentAdapter,
      launcher: noIntentLauncher,
      heartbeatIntervalMs: 60_000,
      readNativeActivity: async () => null,
    });
    noIntent.setPowerGeneration(1);
    noIntent.observePowerBoundary('resuming', 1);
    noIntent.observePowerBoundary('resume-ready', 1);
    // 连续多次电源通知：幂等 NoWork，绝不累积等待任务或请求。
    for (let i = 0; i < 3; i += 1) await noIntent.resume();
    assert(noIntentAdapter.calls.length === 0 && noIntentLauncher.calls.length === 0 &&
      noIntent.state === 'stopped',
    `no active control intent must be a zero-work NoWork (adapter=${noIntentAdapter.calls.join(',')}, launcher=${noIntentLauncher.calls.join(',')}, state=${noIntent.state})`);
    // side栏常驻 / savedIdentity / configured / 默认 enabled 开关都不是活动意图。
    noIntent.setSavedIdentity({ manufacturer: 'GPD', model: 'G1618-05' });
    await noIntent.resume();
    assert(noIntentAdapter.calls.length === 0 && noIntentLauncher.calls.length === 0,
      'savedIdentity/config must never be promoted to an active control intent');
  }

  // B 组：本地 JS 为空、但 native 有活动记录 ⇒ 可重接（不据"process 为空"判无 Host）。
  {
    const reattachAdapter = new FakeAdapter();
    const reattachLauncher = new FakeLauncher();
    const reattach = new FanHostLifecycle({
      enabled: true,
      adapter: reattachAdapter,
      launcher: reattachLauncher,
      heartbeatIntervalMs: 60_000,
      readNativeActivity: async () => ({
        schemaVersion: 1,
        active: true,
        recoverable: false,
        revision: 4,
        curve: [{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 25 }, { tempC: 70, dutyPercent: 70 }, { tempC: 100, dutyPercent: 100 }],
      }),
    });
    assert(await reattach.reattachRenderer(),
      'a same-run renderer rebuild must be able to adopt the native-confirmed intent');
    assert(reattachAdapter.calls.length === 0 && reattachLauncher.calls.length === 0,
      'adopting the recorded intent must not start the Host or issue any request');
  }

  // E 组（§5.1）：同 run 重接**不得**重复 Open / 重复下发同一条曲线。
  {
    const liveAdapter = new LiveSessionAdapter();
    const live = new FanHostLifecycle({
      enabled: true,
      adapter: liveAdapter,
      launcher: new FakeLauncher(),
      heartbeatIntervalMs: 60_000,
      readNativeActivity: async () => ({
        schemaVersion: 1,
        active: true,
        recoverable: false,
        revision: 2,
        curve: [{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 25 }, { tempC: 70, dutyPercent: 70 }, { tempC: 100, dutyPercent: 100 }],
      }),
    });
    // 会话仍在：只接上（同步意图 + 客户端 lease），不重开 HC、不重发曲线。
    liveAdapter.calls.length = 0;
    const bound = await live.reattachAfterRendererRestart();
    assert(bound, 'a live resident session must be re-attachable');
    assert(!liveAdapter.calls.includes('open') && !liveAdapter.calls.includes('open-events') &&
      !liveAdapter.calls.includes('enable') && !liveAdapter.calls.includes('preset'),
    `re-attach must not re-open HC or re-send the same curve (calls=${liveAdapter.calls.join(',')})`);
    // R1 持有曲线但没有客户端 lease ⇒ 只可 fresh acquire，不得据此判 Host 不健康。
    assert(liveAdapter.calls.includes('acquire') && live.currentLease !== null,
      `a missing client lease must be freshly acquired, not treated as an unhealthy Host (calls=${liveAdapter.calls.join(',')})`);
    await live.close();
  }

  // E 组（§5.2）：崩溃前仍有效的记录 ⇒ 一次有界恢复并**实际再调**。
  const readOrdinaryCrashPower = async () => ({ generation: 1, known: true, phase: 'ready' as const,
    notificationPending: false, resumeReady: false, physicalWakeObserved: false, hardwareWritesAllowed: true,
    inputReady: true, hibernateAvailable: true });
  {
    const crashAdapter = new FakeAdapter();
    const crashLauncher = new FakeLauncher();
    const crashCurve = [{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 25 }, { tempC: 70, dutyPercent: 70 }, { tempC: 100, dutyPercent: 100 }];
    const crash = new FanHostLifecycle({
      enabled: true,
      adapter: crashAdapter,
      launcher: crashLauncher,
      heartbeatIntervalMs: 60_000,
      readNativePowerState: readOrdinaryCrashPower,
      readNativeActivity: async () => ({
        schemaVersion: 1,
        active: false,
        recoverable: true,
        revision: 9,
        curve: crashCurve,
        deviceClass: 'HandheldCompanion.Devices.GPDWin5',
      }),
    });
    assert(await crash.recoverAfterUncleanExit(),
      'an unclean prior run with a still-valid record must recover once');
    assert(crashAdapter.calls.includes('enable') && crashAdapter.calls.filter((call) => call === 'enable').length === 1,
      `crash recovery must actually re-apply the curve exactly once (calls=${crashAdapter.calls.join(',')})`);
    assert(crashLauncher.calls.join(',') === 'start',
      `crash recovery must take the controlled start path once (launcher=${crashLauncher.calls.join(',')})`);
    await crash.close();
  }

  // E 组：资格不成立时**一律不自动开启**（正常退出 / 曾配置但未启用 / 已 disable /
  // 旧 P2 记录 / 损坏 / 跨系统启动都由 native 记录裁定；前端另拒"不同设备"）。
  {
    const ineligibleAdapter = new FakeAdapter();
    const ineligibleLauncher = new FakeLauncher();
    const ineligible = new FanHostLifecycle({
      enabled: true,
      adapter: ineligibleAdapter,
      launcher: ineligibleLauncher,
      heartbeatIntervalMs: 60_000,
      readNativeActivity: async () => ({
        schemaVersion: 1,
        active: false,
        recoverable: false,
        revision: 0,
        curve: [{ tempC: 0, dutyPercent: 0 }, { tempC: 100, dutyPercent: 100 }],
      }),
    });
    assert((await ineligible.recoverAfterUncleanExit()) === false &&
      ineligibleAdapter.calls.length === 0 && ineligibleLauncher.calls.length === 0,
    'a normal-exit / configured-only / disabled record must not auto-open');
  }
  {
    const mismatchAdapter = new FakeAdapter();
    const mismatch = new FanHostLifecycle({
      enabled: true,
      adapter: mismatchAdapter,
      launcher: new FakeLauncher(),
      heartbeatIntervalMs: 60_000,
      readNativePowerState: readOrdinaryCrashPower,
      readNativeActivity: async () => ({
        schemaVersion: 1,
        active: false,
        recoverable: true,
        revision: 3,
        curve: [{ tempC: 0, dutyPercent: 0 }, { tempC: 100, dutyPercent: 100 }],
        deviceClass: 'HandheldCompanion.Devices.ROGAlly',
      }),
    });
    // 记录里的设备类与本次握手不同 ⇒ 不写硬件（FakeAdapter 握手是 GPDWin5）。
    assert((await mismatch.recoverAfterUncleanExit()) === false &&
      mismatchAdapter.calls.includes('handshake') && !mismatchAdapter.calls.includes('enable'),
      'a device mismatch must not auto-apply the recorded curve');
    await mismatch.close();
  }

  // A 组变异控制：把"运行期逐文件 certutil / 依赖全扫"加回必须被抓（本仓源码判据）。
  assert(!bridgeSource.includes('certutil.exe') && !bridgeSource.includes('validateFanHostDependencies') &&
    !deploymentSource.includes('certutil.exe') && !deploymentSource.includes('validateFanHostDependencies'),
    'runtime per-file hashing must stay removed from the bridge');
  assert(bridgeSource.includes('ensureFanHostDeployment') &&
    deploymentSource.includes('FAN_HOST_DEPLOYMENT_RECORD_FILE') &&
    deploymentSource.includes('deployment-record-hit'),
  'the launcher must gate on the small deployment record, not on a per-file scan');

  // ---------------------------------------------------------------------------
  // A 组（§7 调用次数验收）：部署边界判定用**实际调用次数**证明
  // "正常开启：逐文件 certutil=0、重复安装验证=0、全文件遍历/哈希=0"，
  // 而"记录缺失/不匹配"才允许**恰好一次**完整初始化（含便携包/旧安装首次开启）。
  // ---------------------------------------------------------------------------
  await originalDeploymentRecordCases();

  // ---------------------------------------------------------------------------
  // FAN-929（2026-09-27 用户裁决）：运行期周期成本消除的承重验证
  // ---------------------------------------------------------------------------
  // ① Host profile watchdog 必须是**事件驱动**（一次性武装），不得再有常驻 1 Hz；
  // ② AC/DC 语义改为**写时电源档对齐**（ApplyCurveCore 内），不再靠轮询；
  // ③ 周期诊断写（每 5 tick 一条）撤销，只在 tick 真的动作时留证；
  // ④ 渲染侧运行期自证回读从 1 Hz 降到 5 s；
  // ⑤ AC/DC 由 App.vue 事件触发一次曲线重放。
  const watchdogStart = hostSource.slice(hostSource.indexOf('private void EnsurePowerProfileWatchdog()'),
    hostSource.indexOf('private void PowerProfileWatchdogTick('));
  const watchdogTick = hostSource.slice(hostSource.indexOf('private void PowerProfileWatchdogTick('),
    hostSource.indexOf('private bool PowerProfileWatchdogTickCore('));
  const watchdogCoreAdmission = /private bool PowerProfileWatchdogTickCore\([^)]*\)\s*\{[\s\S]*?if \(!IsFanDispatchOwnerCurrent\(dispatchOwner\)[^\n]*return false;/.exec(hostSource)?.[0] ?? '';
  const watchdogArms = hostSource.match(/\bpowerProfileWatchdog\??\.Change\s*\(/g) ?? [];
  assert(/powerProfileWatchdog\s*=\s*new Timer\(_ => PowerProfileWatchdogTick\(replayOwner\), null, Timeout\.Infinite, Timeout\.Infinite\);/.test(watchdogStart) &&
    watchdogStart.includes('powerProfileWatchdog.Change(0, Timeout.Infinite);') &&
    hostSource.includes('powerProfileWatchdog.Change(Math.Max(0, delayMs), Timeout.Infinite);') &&
    watchdogArms.length === 2,
  'the profile watchdog must be armed event-driven (one-shot), never as a resident 1 Hz poll');
  assert(!hostSource.includes('tick % 5 == 0') &&
    /if \(acted\)\s*Diagnostic\?\.Invoke\("profile\.watchdog-sample", PowerProfileWatchdogDiagnostics\);/.test(watchdogTick) &&
    (hostSource.match(/Diagnostic\?\.Invoke\("profile\.watchdog-sample"/g) ?? []).length === 1 &&
    watchdogStart.includes('mode = "event-driven"') && watchdogStart.includes('intervalMs = 0'),
  'the periodic watchdog diagnostic write must be event-only and the diagnostics must state event-driven');
  assert(/var replayOwner = CaptureFanDispatchOwner\(\);\s*powerProfileWatchdog = new Timer/.test(watchdogStart) &&
    /if \(timerOwner is \{ \} producer && \(!IsFanDispatchOwnerCurrent\(producer\) \|\| AreTemperatureWritesBlocked\(\)\)\) return;\s*var started/.test(watchdogTick) &&
    watchdogTick.includes('var dispatchOwner = timerOwner ?? CaptureFanDispatchOwner(admittedEpoch);') &&
    watchdogTick.includes('OnStaPowerBounded(() => PowerProfileWatchdogTickCore(admittedEpoch, dispatchOwner)') &&
    watchdogTick.includes('PowerProfileWatchdogTickCore(admittedOwner: timerOwner)') &&
    /\(long\? admittedModeEpoch = null, FanDispatchOwner\? admittedOwner = null\)/.test(watchdogCoreAdmission) &&
    watchdogCoreAdmission.includes('var dispatchOwner = admittedOwner ?? CaptureFanDispatchOwner(admittedGateEpoch);') &&
    hostSource.includes('msiAdmissionEpoch: admittedGateEpoch'),
  'the watchdog must reject a stale or blocked timer owner and preserve the admitted owner through replay');
  // FAN-931 P1.5（2026-09-27 裁决）：一次性武装必须为两条"有界延迟复核"补上**消费者**——
  // 否则 ①discard→等 Applied 的 2 s 截止点永远不会被报告（只有截止之后那一拍才看得到），
  // ②克隆失败的有限重试永远不会真的发生（retry-exhausted 也不可达）。
  // 同时必须仍是边沿驱动：无 pending、本拍未消费到 discard 边沿 ⇒ 0 tick，不得变成 2 s 常驻轮询。
  assert(hostSource.includes('private void ArmBoundedProfileWatchdogFollowUp()') &&
    hostSource.includes('private void RequestPowerProfileWatchdogTick(int delayMs = 0)') &&
    hostSource.includes('externalProfileQueue.DiscardedAppliedDeadlineRemainingMs(') &&
    hostSource.includes('externalProfileQueue.HasRetryPending()'),
  'the one-shot profile watchdog must still have consumers for its bounded follow-ups (discard deadline + retry)');
  const followUpRegion = hostSource.slice(hostSource.indexOf('private void ArmBoundedProfileWatchdogFollowUp()'),
    hostSource.indexOf('private void UnsubscribeExternalProfileEvents()'));
  assert(followUpRegion.includes('if (profileWatchdogDiscardBoundaryConsumed)'),
    'the discard-deadline follow-up must only be armed when this tick really consumed a discard boundary (no resident re-arm loop)');
  assert(!/powerProfileWatchdog\.Change\(0,\s*\d/.test(hostSource),
    'negative control: a fixed-interval resident watchdog arm (Change(0, <ms>)) must be rejected');
  assert(hostSource.includes('if (profilePowerLineOnline is null || profilePowerLineOnline.Value != online)') &&
    (hostSource.match(/CaptureHcProfileTemplate\(online\);/g) ?? []).length >= 2 &&
    hostSource.includes('SelectHcDefaultProfileForPowerLine(candidates, online)') &&
    hostSource.includes('profilePowerLineOnline = online;'),
  'write-time and event refresh must use the same live AC/DC observation for template selection and bookkeeping');
  assert(bridgeSource.includes('async reapplyActiveCurve(reason: string, isCurrent?: () => boolean): Promise<boolean>') &&
    shellSource.includes("fanHostLifecycle.reapplyActiveCurve('ac-changed', current)"),
  'AC/DC must drive exactly one curve replay from the renderer event, not from Host polling');
  const telemetryInterval = /telemetryTimer = window\.setInterval\(\(\) => \{ void refreshTelemetry\(\); \}, (\d+)\);/.exec(switchSource);
  assert(telemetryInterval !== null && telemetryInterval[1] === '5000',
    `the running-phase self-proof readback must be 5 s, got ${telemetryInterval === null ? 'no interval' : telemetryInterval[1]}`);
  // FAN-931 P1.4（2026-09-27 裁决）：展示轮询只在「本页激活**且**可见」时运行。
  // KeepAlive 缓存下切走只触发 onDeactivated（不触发 onUnmounted），旧实现让隐藏页继续
  // 每 5 s 读一次 Host 状态；document 隐藏同样要停。
  assert(switchSource.includes('onActivated(() => {') && switchSource.includes('onDeactivated(() => {') &&
    switchSource.includes("document.addEventListener('visibilitychange', onDocumentVisibilityChange)") &&
    switchSource.includes("document.removeEventListener('visibilitychange', onDocumentVisibilityChange)"),
  'the cached fan page must stop display polling on deactivate/hide and re-read on re-activate');
  const startTelemetryRegion = switchSource.slice(switchSource.indexOf('function startTelemetry('),
    switchSource.indexOf('function stopTelemetry()'));
  assert(startTelemetryRegion.includes('if (!viewActive || !viewVisible) return;'),
    'startTelemetry must refuse to revive a hidden/deactivated page timer (async enable/adopt returns)');
  const stopTelemetryRegion = switchSource.slice(switchSource.indexOf('function stopTelemetry()'),
    switchSource.indexOf('function onDocumentVisibilityChange()'));
  assert(stopTelemetryRegion.includes('telemetryGeneration += 1;'),
    'stopping telemetry must invalidate in-flight results (view generation)');
  const refreshRegion = switchSource.slice(switchSource.indexOf('async function refreshTelemetry()'),
    switchSource.indexOf('function startTelemetry('));
  assert(refreshRegion.includes('if (telemetryInFlightGeneration === telemetryGeneration) return;') &&
    refreshRegion.includes('const intentEpoch = controlCommitEpoch;') &&
    refreshRegion.includes('if (generation !== telemetryGeneration || intentEpoch !== controlCommitEpoch) return;'),
  'refreshTelemetry must keep at most one GET in flight and discard late results by view generation');
  // 负例：退回"无条件起定时器"的旧形态（隐藏页仍取数）必须被本规则抓住。
  assert(!/function startTelemetry\([^)]*\): void \{\s*if \(telemetryTimer !== null\) return;/.test(switchSource),
    'negative control: an unconditional startTelemetry (old hidden-page-polling shape) must be rejected');
  // 功能性：AC/DC 重放只在**有活动曲线**时发一次写，且不重开 HC；无曲线时零请求。
  {
    const acAdapter = new FakeAdapter();
    const acLauncher = new FakeLauncher();
    const ac = newFanLifecycle({ enabled: true, adapter: acAdapter, launcher: acLauncher, heartbeatIntervalMs: 60_000 });
    const acCurve = [{ tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 25 }, { tempC: 70, dutyPercent: 70 }, { tempC: 100, dutyPercent: 100 }];
    assert((await ac.reapplyActiveCurve('ac-changed')) === false && acAdapter.calls.length === 0,
      'AC/DC replay without an active curve must issue zero requests');
    await ac.start();
    await ac.apply(acCurve);
    const beforeReplay = acAdapter.calls.length;
    assert(await ac.reapplyActiveCurve('ac-changed') === true,
      'AC/DC replay must re-apply the active curve');
    const replayCalls = acAdapter.calls.slice(beforeReplay);
    assert(replayCalls.filter((call) => call === 'enable').length <= 1 && !replayCalls.includes('open'),
      `AC/DC replay must reuse the open HC session with at most one write (calls=${replayCalls.join(',')})`);
    await ac.close();
  }

  console.log('fan host lifecycle selftest: PASS (dark launch, gate, lease, restore, suspend/resume, close, FAN-926R on-demand admission)');
  console.log(JSON.stringify({ ok: true, checks: lifecycleAssertions, hardwareCalls: 0, scope: 'legacy lifecycle source contracts and inert Host/launcher behavior; no physical fan or OEM verification' }));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
  // 失败路径必须强制退出：各场景以 heartbeatIntervalMs: 0 启停租约续租定时器，
  // 当断言在 close() 成功之前抛出时该定时器仍然存活，Node 事件循环不会清空 ⇒
  // 进程永久挂起、退出码不可见（实测：F-2 断言处挂起 30 s 未退出）。
  // 这只恢复失败可观测性，不改变任何断言与生产行为（与 game_valve_race / m2 / speedhack 套件一致）。
  process.exit(1);
});
