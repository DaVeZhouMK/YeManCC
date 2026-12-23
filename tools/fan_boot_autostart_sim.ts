/**
 * FAN-932 模拟环节：用生产的 `ensureFanAutoStart`（从 src/App.vue 抽取真实源码）
 * 驱动真实的 `FanHostLifecycle` + 替身适配器/启动器，验证「开机/休眠唤醒启动风扇」
 * 开关为**开**时，开机与唤醒两条边沿是否真的会启动 Host 并下发保存曲线。
 *
 * 为什么抽源码而不是重写一份：重写只能证明"我写了个一样的函数"，抽源码能证明
 * 生产编排本身在两条边沿上真的走到了 start + apply，且默认关/已有意图/机型不适配
 * 时零动作、不伪造成功。
 *
 * 注入方式：源码里的依赖（fanHostLifecycle / readSettingsSection / getFanFeatureSettings /
 * getFanPresetCurve / fanDiagnosticLog）通过**闭包读 env** 注入——不能一次性解构复制，
 * 否则测试中途改偏好/换生命周期不会生效（本文件第一版就踩了这个坑）。
 *
 * 安全边界：全程不启动任何真实进程（launcher 是替身）、不发任何 HTTP、不碰 EC/HID/HC。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FanHostLifecycle } from '@/bridge/fanHost';
import { NoIoHost } from './fixtures/fan_no_io_host';
import type { FanApiAdapter, FanHandshake, FanLease, FanNode, FanPreset, FanResumeRequest, FanState } from '@/bridge/fanApi';
import { isSharedPowerLifecycleAdmitted, type SharedPowerLifecycleSnapshot } from '@/bridge/powerLifecycleState';

const root = process.cwd();
const SAVED_CURVE: FanNode[] = [
  { tempC: 0, dutyPercent: 0 },
  { tempC: 40, dutyPercent: 22 },
  { tempC: 70, dutyPercent: 55 },
  { tempC: 100, dutyPercent: 95 },
];

// ── 从 App.vue 抽取真实编排入口 ────────────────────────────────────────────────
const appSource = readFileSync(process.env.YMCC_FAN_AUTO_APP_SOURCE || join(root, 'src/App.vue'), 'utf8');
const fnStart = appSource.indexOf('function ensureFanAutoStart(');
const fnEnd = appSource.indexOf('const router = useRouter();', fnStart);
assert(fnStart >= 0 && fnEnd > fnStart,
  'App.vue must expose the single shared `ensureFanAutoStart` entry between its declaration and the router setup');
let fnSource = appSource.slice(fnStart, fnEnd).trimEnd();
const signature = fnSource.split('\n');
assert(signature[0].startsWith('function ensureFanAutoStart('),
  'the auto-start entry signature must stay on one line for the simulation to strip its TypeScript types');
signature[0] = 'function ensureFanAutoStart(reason, generation = 0) {';
fnSource = signature.join('\n').replace(/readSettingsSection<[^<>]*>/g, 'readSettingsSection')
  .replace('fanStartupPreferenceReader(current: () => boolean)', 'fanStartupPreferenceReader(current)');
// The public wake event keeps its original request before the automatic
// preference is read. Include that actual App owner, not a direct ensure call.
const wakeStart = appSource.indexOf('function onFanResumeReady(');
const wakeEnd = appSource.indexOf('\nfunction onPowerResumed(', wakeStart);
assert(wakeStart >= 0 && wakeEnd > wakeStart, 'APP_FAN_WAKE_ENTRY_UNIQUE');
const wakeLines = appSource.slice(wakeStart, wakeEnd).trimEnd().split('\n');
wakeLines[0] = 'function onFanResumeReady(resumeGeneration, fromPublicReady = false, receipt) {';
const wakeSource = wakeLines.join('\n').replace(/false as const/g, 'false').replace('(error: unknown) =>', '(error) =>');
const fanPublicDelivery = appSource.match(/^    if \(admitted\).*\.retryAfterPublicReady\?\.\(state\);$/m)?.[0];
assert(fanPublicDelivery, 'actual public Ready retry delivery missing');
const requestTrackingSource = appSource.match(/^const fanWakeRequests = .*;\r?\n\s*function rememberFanWakeRequest\([^\n]*\n[\s\S]*?^\}/m)?.[0];
const requestTrackingJs = requestTrackingSource?.replace('new Map<number, FanWakeRequest>()', 'new Map()')
  .replace('rememberFanWakeRequest(generation: number): FanWakeRequest', 'rememberFanWakeRequest(generation)')
  ?? 'let fanWakeRequest = null;'; // Retain the released App as a negative control.
const resumingStart = appSource.indexOf('function onPowerResuming(');
const resumingEnd = appSource.indexOf('\nfunction onPowerResumeReady(', resumingStart);
assert(resumingStart >= 0 && resumingEnd > resumingStart, 'APP_FAN_RESUMING_ENTRY_UNIQUE');
const resumingLines = appSource.slice(resumingStart, resumingEnd).trimEnd().split('\n');
resumingLines[0] = resumingLines[0].replace('e: Event', 'e').replace('): void {', ') {');
const resumingSource = resumingLines.join('\n');
const committedStart = appSource.indexOf('function requestFanCommittedResume(');
const committedEnd = appSource.indexOf('\n// FAN-938 R4:', committedStart);
assert(committedStart >= 0 && committedEnd > committedStart, 'APP_FAN_COMMITTED_ENTRY_UNIQUE');
const committedLines = appSource.slice(committedStart, committedEnd).trimEnd().split('\n');
committedLines[0] = 'function requestFanCommittedResume(generation) {';
const committedSource = committedLines.join('\n');
assert(fnSource.includes('fanHostLifecycle.start(') && fnSource.includes('fanHostLifecycle.apply(') &&
  fnSource.includes('gate.writeReady') && fnSource.includes('fanHostLifecycle.hasControlIntent'),
'source extraction lost the production start/apply/gate/intent logic; actual recovery authority is checked at dispatch below');

function state(name = 'Ready'): FanState {
  return {
    state: name,
    hardwareWrites: false,
    hardwareWritesObserved: false,
    oemRestoreConfirmed: ['OEM', 'Released', 'Closed', 'Stopped', 'AwaitingControl', 'Suspended'].includes(name),
  };
}

class SimAdapter implements FanApiAdapter {
  readonly enabled = true;
  readonly calls: string[] = [];
  readonly enabledNodeSets: Array<readonly FanNode[]> = [];
  readonly sessionTransitions: string[] = [];
  private hostOpened = false;
  private hostEventsOpened = false;
  handshakeResult: FanHandshake = {
    ok: true,
    supported: true,
    deviceClass: 'HandheldCompanion.Devices.GPDWin5',
    fanRouteWriteReady: true,
    deviceIdentity: { manufacturer: 'GPD', model: 'G1618-05', product: 'G1618-05', bios: '2.20' },
  };
  get handshakes(): number { return this.calls.filter((c) => c === 'handshake').length; }
  get enables(): number { return this.calls.filter((c) => c === 'enable').length; }
  async handshake() { this.calls.push('handshake'); return this.handshakeResult; }
  protected hostSnapshot(): FanState {
    return { ...state('AwaitingControl'), powerState: 'On', protocolVersion: '2',
      openCalled: this.hostOpened, openEventsCalled: this.hostEventsOpened,
      controlAccepting: this.hostOpened && this.hostEventsOpened };
  }
  async getState() { this.calls.push('state'); return this.hostSnapshot(); }
  async enable(nodes: readonly FanNode[]) {
    this.calls.push('enable');
    this.enabledNodeSets.push(nodes.map((n) => ({ ...n })));
    return state('Applied');
  }
  async applyPreset(_name: FanPreset, _leaseId?: string, nodes?: readonly FanNode[]) {
    this.calls.push('preset');
    if (nodes) this.enabledNodeSets.push(nodes.map((n) => ({ ...n })));
    return state('Applied');
  }
  async disable() { this.calls.push('disable'); return state('OEM'); }
  async open() { this.calls.push('open'); this.hostOpened = true; this.sessionTransitions.push('Open'); return state('Open'); }
  async openEvents() { this.calls.push('open-events'); this.hostEventsOpened = true; this.sessionTransitions.push('OpenEvents'); return state('Events'); }
  async acquireControl(): Promise<FanLease> { this.calls.push('acquire'); return { leaseId: 'sim-lease', generation: 1 }; }
  async heartbeat(leaseId: string): Promise<FanLease> { this.calls.push('heartbeat'); return { leaseId, generation: 1 }; }
  async releaseControl() { this.calls.push('release'); return state('Released'); }
  async restoreOem() { this.calls.push('restore'); return state('OEM'); }
  async suspend() { this.calls.push('suspend'); return state('Suspended'); }
  async resume() {
    this.calls.push('resume');
    // /api/resume belongs to the Host's existing owner, not extra frontend Open calls.
    this.hostOpened = true; this.sessionTransitions.push('Open');
    this.hostEventsOpened = true; this.sessionTransitions.push('OpenEvents');
    return this.hostSnapshot();
  }
  async close() {
    this.calls.push('close'); this.hostOpened = false; this.hostEventsOpened = false;
    return { ...state('Stopped'), protocolVersion: '2', openCalled: false, openEventsCalled: false,
      hardwareWritesEnabled: false, hcVirtualCloseReturned: true, hcDeviceManagerStopCompleted: true };
  }
  async shutdown() { this.calls.push('shutdown'); }
}

/** Current shared fixture retains real Open/Events/lease/receipt facts for owner-race cases. */
class AutoOwnerHost extends NoIoHost {
  factoryType = 'HandheldCompanion.Devices.GPDWin5';
  completeResume = true;
  powerState = 'On';
  readonly enabledNodeSets: Array<readonly FanNode[]> = [];
  get enables(): number { return this.calls.filter(c => c === 'enable').length; }
  async enable(nodes?: readonly FanNode[]) { if (nodes) this.enabledNodeSets.push(nodes.map(n => ({...n}))); return super.enable(); }
}
class SimLauncher {
  readonly calls: string[] = [];
  async start() { this.calls.push('start'); return { pid: 4242, executable: 'sim-host.exe' }; }
  async stop() { this.calls.push('stop'); }
}

/** Same inert owner facts, with explicit Close/exact-exit evidence for auto control. */
class AutomaticRecoveryHost extends AutoOwnerHost {
  owner = 1;
  readonly trace: string[] = [];
  readonly closedOwners: number[] = [];
  readonly enabledOwners: number[] = [];
  readonly eventsOwners: number[] = [];
  overrideState: Partial<FanState> = {};
  override snapshot(): FanState { return { ...super.snapshot(), ...this.overrideState }; }
  override async getState() {
    this.trace.push(this.owner + ':state');
    return super.getState();
  }
  override async open() { this.trace.push(this.owner + ':open'); return super.open(); }
  override async openEvents() {
    this.trace.push(this.owner + ':events'); this.eventsOwners.push(this.owner); this.stateName = 'AwaitingControl';
    return super.openEvents();
  }
  override async enable(nodes?: readonly FanNode[]) {
    assert(this.opened && this.events && this.lease, 'automatic writes require actual Open/Events/lease');
    this.trace.push(this.owner + ':enable'); this.enabledOwners.push(this.owner);
    return super.enable(nodes);
  }
  override async close() {
    this.trace.push(this.owner + ':close'); this.closedOwners.push(this.owner);
    const snapshot = await super.close();
    return { ...snapshot, oemRestoreConfirmed: false, oemPhysicalOwnershipConfirmed: false };
  }
  nextOwner() {
    this.owner += 1; this.opened = this.events = this.closed = false; this.lease = null;
    this.generation = this.attempt = 0; this.stateName = 'AwaitingControl'; this.powerState = 'Unknown'; this.overrideState = {};
  }
}
class AutomaticRecoveryLauncher extends SimLauncher {
  constructor(private readonly host: AutomaticRecoveryHost, private readonly adoptFirst: boolean) { super(); }
  override async start() {
    const process = await super.start();
    const launches = this.calls.filter(call => call === 'start').length;
    assert(launches <= 2, 'one automatic request cannot repeatedly replace its Host');
    if (launches > 1) this.host.nextOwner();
    this.host.trace.push(this.host.owner + ':launch');
    return { ...process, pid: 4241 + this.host.owner, adopted: this.adoptFirst && launches === 1 };
  }
  override async stop() {
    await super.stop(); this.host.trace.push(this.host.owner + ':exit');
  }
}
/**
 * FAN-933 用的「唤醒后常驻 Host」替身：睡眠时 HC 已按顺序 Close，所以
 * `getState()` 报 Suspended + openCalled=false；只有收到一次 `/api/resume` 之后，
 * 再经过若干次只读探测才收敛为 AwaitingControl + openCalled/openEventsCalled=true
 * （快速接受 ≠ 完成，正是本次事故的关键）。
 */
class WakeHostAdapter extends SimAdapter {
  resumeCalls = 0;
  /** resume 之后需要几次 getState 才收敛（模拟 Host 侧 Open/OpenEvents 耗时）。 */
  convergeAfterPolls = 2;
  /** true = 直接把 Host 当成已经重开好的会话（矩阵第 8 项：rearm 必须 no-op）。 */
  alreadyOpen = false;
  private pollsAfterResume = 0;
  override async resume(_request: FanResumeRequest): Promise<FanState> {
    this.calls.push('resume');
    this.resumeCalls += 1;
    this.pollsAfterResume = 0;
    return this.suspendedSnapshot();
  }
  override async getState(): Promise<FanState> {
    this.calls.push('state');
    if (this.alreadyOpen) return this.admissibleSnapshot();
    if (this.resumeCalls > 0) {
      this.pollsAfterResume += 1;
      if (this.pollsAfterResume >= this.convergeAfterPolls) return this.admissibleSnapshot();
    }
    return this.suspendedSnapshot();
  }
  private suspendedSnapshot(): FanState {
    const snapshot = state('Suspended');
    snapshot.powerState = 'Suspended';
    snapshot.openCalled = false;
    snapshot.openEventsCalled = false;
    snapshot.hardwareWritesEnabled = false;
    return snapshot;
  }
  private admissibleSnapshot(): FanState {
    const snapshot = state('AwaitingControl');
    snapshot.powerState = 'On';
    snapshot.protocolVersion = '2';
    snapshot.openCalled = true;
    snapshot.openEventsCalled = true;
    snapshot.controlAccepting = true;
    return snapshot;
  }
}

interface SimEnv {
  lifecycle: FanHostLifecycle;
  sharedPower?: SharedPowerLifecycleSnapshot;
  preference: boolean;
  curveUnavailable?: boolean;
  recoverCurve?: boolean;
  readPreference?: (strict: boolean) => Promise<{ fanControl?: boolean }>;
  readFailed?: boolean;
  settingsGeneration?: number;
  autoApplyInputs: FanNode[][];
  autoStartInputs: Array<{ manualRecovery?: boolean; publishedWakeGeneration?: number; reason?: string } | undefined>;
  featureEnabled: boolean;
  curve: FanNode[];
  logs: string[];
  aiMockActive: boolean;
}

/** 用真实生产源码 + 可中途变更的 env 组装一个编排实例。 */
function buildOrchestrator(lifecycle: FanHostLifecycle, logs: string[]) {
  const env: SimEnv = {
    lifecycle,
    preference: false,
    autoApplyInputs: [],
    autoStartInputs: [],
    featureEnabled: true,
    curve: SAVED_CURVE.map((n) => ({ ...n })),
    logs,
    aiMockActive: false,
  };
  const factory = new Function('env', 'isPowerAdmitted', [
    'let latestResumeGeneration = 0;',
    'let aiFanMockActive = env.aiMockActive;',
    'let fanAutoStartChain = Promise.resolve();',
    'let fanAutoStartTransitionGeneration = -1;',
    'let fanBootAutoStartDone = false;',
    'const fanAutoStartGenerations = new Set();',
    requestTrackingJs,
    'const getSharedPowerLifecycle = () => env.sharedPower ?? null;',
    'const isSharedPowerLifecycleAdmitted = isPowerAdmitted;',
    'let resumeLifecycleActive = true;',
    'let resumeVideoTimer = null;',
    'const window = { clearTimeout() {} };',
    'const tdpRuntimeStore = { invalidatePower() {} };',
    'const suspendBackgroundVideo = () => {};',
    'const notePowerTransitionGeneration = (e) => { const g = Number(e.detail.generation); env.lifecycle.setPowerGeneration(g); return g; };',
    // 依赖一律闭包读 env，保证测试中途改开关/换生命周期即时生效。
    'const fanHostLifecycle = {',
    '  get hasControlIntent() { return env.lifecycle.hasControlIntent; },',
    '  get controlCancellationRevision() { return env.lifecycle.controlCancellationRevision; },',
    '  get coordinatorSnapshot() { return env.lifecycle.coordinatorSnapshot; },',
    '  resumeAfterNativeReady: (g, committed) => env.lifecycle.resumeAfterNativeReady(g, committed),',
    '  retryCrashRecoveryAfterPublicWake: (g) => env.lifecycle.retryCrashRecoveryAfterPublicWake(g),',
    '  publishedStartupWakeAdmission: (g, current, preferenceStillOn) => env.lifecycle.publishedStartupWakeAdmission(g, current, preferenceStillOn),',
    '  observePowerBoundary: (event, g) => env.lifecycle.observePowerBoundary(event, g),',
    '  start: (options) => { env.autoStartInputs.push(options ? {...options} : undefined); return env.lifecycle.start(options); },',
    '  apply: (nodes, wakeGeneration) => { env.autoApplyInputs.push(nodes.map(n => ({...n}))); return env.lifecycle.apply(nodes, wakeGeneration); },',
    '};',
    'const getSettingsGeneration = () => env.settingsGeneration ?? 1;',
    'const getSettingsRecoveryState = () => env.readFailed ? {status:"runtime-fallback",reason:"read-failed"} : {status:"ready",reason:null};',
    'const readSettingsSection = async (_, options) => env.readPreference ? env.readPreference(options?.retryTransientRead === true) : ({ fanControl: env.preference });',
    // No scene override: these cases consume the enabled/disabled startup preference.
    'const readBootModeFanIntent = async () => null;',
    'const isFanFeatureRequested = () => env.featureEnabled === true && !env.curveUnavailable;',
    'const confirmFanStartupCurve = async current => { if (!current() || !env.featureEnabled || !env.recoverCurve) return false; env.curveUnavailable = false; return true; };',
    'const getFanFeatureSettings = () => ({ featureEnabled: env.featureEnabled, preset: "balanced" });',
    'const getFanPresetCurve = () => env.curve.map((n) => ({ ...n }));',
    'const fanDiagnosticLog = (event, detail) => { env.logs.push(event + (detail ? " " + JSON.stringify(detail) : "")); };',
    fnSource,
    wakeSource,
    resumingSource,
    committedSource,
    'function observePublicReady(state) { env.sharedPower = state; const admitted = isSharedPowerLifecycleAdmitted(state); ' + fanPublicDelivery + ' }',
    'return { ensureFanAutoStart, onFanResumeReady, requestFanCommittedResume, observePublicReady, onPowerResuming: (g) => onPowerResuming({detail:{generation:g}}), autoStartSettled: () => fanAutoStartChain, setLatestResumeGeneration: (g) => { latestResumeGeneration = g; } };',
  ].join('\n'));
  const api = factory(env, isSharedPowerLifecycleAdmitted) as {
    ensureFanAutoStart: (reason: 'boot' | 'resume', generation?: number) => Promise<void>;
    onFanResumeReady: (generation: number) => void;
    onPowerResuming: (generation: number) => void;
    observePublicReady: (state: SharedPowerLifecycleSnapshot) => void;
    requestFanCommittedResume: (generation: number) => void;
    autoStartSettled: () => Promise<void>;
    setLatestResumeGeneration: (g: number) => void;
  };
  return { env, api };
}

const testLifecycles = new Set<FanHostLifecycle>();

function newLifecycle(adapter: FanApiAdapter, launcher: SimLauncher, resumeWaitDeadlineMs?: number, initialNativeGeneration = 0,
  readPowerOverride?: () => Promise<import('@/bridge/api').PowerLifecycleState>): FanHostLifecycle {
  let nativeGeneration = initialNativeGeneration;
  let nativePhase: 'ready' | 'suspending' | 'resuming' = 'ready';
  let nativeResumeReady = initialNativeGeneration === 0;
  const lifecycle = new FanHostLifecycle({
    enabled: true,
    adapter,
    launcher,
    heartbeatIntervalMs: 0,
    ...(resumeWaitDeadlineMs ? { resumeWaitDeadlineMs } : {}),
    requestManualWake: async () => null,
    readNativeActivity: async () => null, // 无 native 活动记录 ⇒ resume 诚实 no-work
    readNativePowerState: readPowerOverride ?? (async () => ({ phase: nativePhase, generation: nativeGeneration,
      hardwareWritesAllowed: nativePhase === 'ready', inputReady: nativePhase === 'ready',
      resumeReady: nativeResumeReady, hibernateAvailable: false })),
  });
  const setGeneration = lifecycle.setPowerGeneration.bind(lifecycle);
  lifecycle.setPowerGeneration = (generation) => { nativeGeneration = generation; setGeneration(generation); };
  const observe = lifecycle.observePowerBoundary.bind(lifecycle);
  lifecycle.observePowerBoundary = (event, generation) => {
    if (event === 'suspending') { nativePhase = 'suspending'; nativeResumeReady = false; }
    if (event === 'resuming') { nativePhase = 'resuming'; nativeResumeReady = false; }
    if (event === 'resume-ready' || event === 'resumed') { nativePhase = 'ready'; nativeResumeReady = true; }
    observe(event, generation);
  };
  testLifecycles.add(lifecycle);
  return lifecycle;
}

/**
 * 复刻 FAN-933 现场：常驻 Host 先在 gen 0 建过会话（用户此前开过/上一次自动启动过），
 * `keepIntent=false` 时再 disable() 交回 OEM（Host 常驻但**无活动意图**），然后经历
 * 一次真实睡眠→唤醒（代次前进到 generation）。
 */
async function armResidentHostAfterWake(
  adapter: WakeHostAdapter,
  launcher: SimLauncher,
  generation: number,
  keepIntent: boolean,
  resumeWaitDeadlineMs?: number,
): Promise<FanHostLifecycle> {
  const lifecycle = newLifecycle(adapter, launcher, resumeWaitDeadlineMs);
  await lifecycle.start();
  await lifecycle.apply(SAVED_CURVE);
  if (!keepIntent) await lifecycle.disable();
  lifecycle.setPowerGeneration(generation);
  lifecycle.observePowerBoundary('suspending', generation);
  lifecycle.observePowerBoundary('resuming', generation);
  lifecycle.observePowerBoundary('resume-ready', generation);
  return lifecycle;
}

const cases: Array<{name: string; ok: boolean; error?: string}> = [];
const observations: unknown[] = [];
async function test(name: string, run: () => Promise<void>): Promise<void> {
  if (process.env.YMCC_FAN_AUTO_CASE && !name.includes(process.env.YMCC_FAN_AUTO_CASE)) return;
  try {
    await run();
    cases.push({name, ok: true});
    console.log(`PASS ${name}`);
  } catch (error) {
    cases.push({name, ok: false, error: String(error)});
    console.log(`FAIL ${name}: ${String(error)}`);
  } finally {
    // All launchers/adapters are fake. Exercise actual Close cancellation so
    // bounded-recovery timers cannot survive the fixture that created them.
    for (const lifecycle of testLifecycles) await lifecycle.close();
    testLifecycles.clear();
  }
}

async function main(): Promise<void> {
  for (const reason of ['boot', 'resume'] as const) {
    for (const fault of ['cold-once', 'stale-on', 'stale-before-apply', 'settings-changed', 'other-error', 'curve-failed', 'curve-recovered', 'curve-replaced-off', 'curve-stale-before-apply'] as const) {
      await test(`AUTO-PREF ${reason} ${fault}`, async () => {
        const adapter = new AutoOwnerHost(), launcher = new SimLauncher();
        const lifecycle = newLifecycle(adapter, launcher, 500);
        const {env, api} = buildOrchestrator(lifecycle, []);
        if (reason === 'resume') {
          lifecycle.setPowerGeneration(3);
          lifecycle.observePowerBoundary('resume-ready', 3);
          api.setLatestResumeGeneration(3);
        }
        let reads = 0, failed = 0;
        env.curveUnavailable = fault.startsWith('curve-') && fault !== 'curve-stale-before-apply';
        env.recoverCurve = fault === 'curve-recovered' || fault === 'curve-replaced-off';
        env.readPreference = async strict => {
          ++reads;
          if (fault === 'curve-stale-before-apply' && env.autoStartInputs.length) env.curveUnavailable = true;
          if (fault.startsWith('curve-')) return { fanControl: fault !== 'curve-replaced-off' || reads === 1 };
          if (fault === 'other-error') throw new Error('not a settings fallback');
          if (fault === 'settings-changed') {
            env.settingsGeneration = 2;
            return {fanControl: true};
          }
          env.readFailed = fault === 'stale-before-apply' ? !!env.autoStartInputs.length
            : fault === 'stale-on' || reads === 1;
          if (env.readFailed) {
            ++failed;
            if (strict) throw new Error('simulated transient settings fault');
            return {fanControl: fault !== 'cold-once'};
          }
          return {fanControl: true};
        };
        await api.ensureFanAutoStart(reason, reason === 'resume' ? 3 : 0);
        observations.push({reason, fault, reads, failed, starts:env.autoStartInputs.length, enables:adapter.enables});
        const recover = fault === 'cold-once' || fault === 'curve-recovered';
        if (fault === 'curve-replaced-off') assert.equal(reads,2);
        if (fault === 'curve-failed') assert.equal(reads,1);
        assert.equal(env.autoStartInputs.length, recover || fault === 'stale-before-apply' || fault === 'curve-stale-before-apply' ? 1 : 0);
        assert.equal(adapter.enables, recover ? 1 : 0);
        assert.equal(env.autoApplyInputs.length, recover ? 1 : 0);
        if (recover) assert.deepEqual(adapter.enabledNodeSets, [SAVED_CURVE]);
        if (fault === 'stale-on' || fault === 'stale-before-apply') assert.equal(failed, 2);
        if (fault === 'other-error' || fault === 'settings-changed') assert.equal(reads, 1);
      });
    }
  }
  for (const stage of ['start', 'apply'] as const) {
    await test(`AUTO-PREF resume OFF during Native grant for ${stage}`, async () => {
      const adapter = new AutoOwnerHost(), launcher = new SimLauncher();
      let armed = false, flipped = false, on = true;
      const lifecycle = newLifecycle(adapter, launcher, 500, 0, async () => {
        if (armed) { on = false; flipped = true; }
        return { phase:'ready', generation:3, hardwareWritesAllowed:true, inputReady:true,
          resumeReady:true, hibernateAvailable:false };
      });
      const {env, api} = buildOrchestrator(lifecycle, []);
      lifecycle.setPowerGeneration(3);
      lifecycle.observePowerBoundary('resume-ready', 3);
      api.setLatestResumeGeneration(3);
      const start = lifecycle.start.bind(lifecycle);
      lifecycle.start = async options => {
        const gate = await start(options);
        if (stage === 'apply') armed = true;
        return gate;
      };
      env.readPreference = async () => {
        if (stage === 'start') armed = true;
        return {fanControl:on};
      };
      await api.ensureFanAutoStart('resume', 3);
      observations.push({stage, flipped, starts:env.autoStartInputs.length, applies:env.autoApplyInputs.length});
      assert.ok(flipped, 'power read was not reached');
      assert.equal(env.autoStartInputs.length, stage === 'start' ? 0 : 1);
      assert.equal(env.autoApplyInputs.length, 0);
      assert.equal(adapter.enables, 0);
    });
  }
  for (const reason of ['boot','resume'] as const) {
    await test('AUTO-FEATURE disabled control skips Host preparation on ' + reason, async () => {
      const adapter = new SimAdapter();
      const launcher = new SimLauncher();
      const lifecycle = newLifecycle(adapter, launcher);
      const {env, api} = buildOrchestrator(lifecycle, []);
      env.preference = true;
      env.featureEnabled = false;
      if (reason === 'resume') {
        lifecycle.setPowerGeneration(3);
        lifecycle.observePowerBoundary('resume-ready', 3);
        api.setLatestResumeGeneration(3);
      }
      await api.ensureFanAutoStart(reason, reason === 'resume' ? 3 : 0);
      observations.push({reason, disabledFeature:true, calls:[...adapter.calls], launcher:[...launcher.calls]});
      assert.deepEqual(launcher.calls, []);
      assert.deepEqual(adapter.calls, []);
      assert.equal(env.autoStartInputs.length, 0);
      assert.equal(lifecycle.hasControlIntent, false);
    });
  }
  // ── S1 默认关：开机边界零动作 ───────────────────────────────────────────────
  await test('S1 偏好关闭：开机边界零动作（不起 Host、不握手、不写）', async () => {
    const logs: string[] = [];
    const adapter = new SimAdapter();
    const launcher = new SimLauncher();
    const lifecycle = newLifecycle(adapter, launcher);
    const { env, api } = buildOrchestrator(lifecycle, logs);
    env.preference = false;
    await api.ensureFanAutoStart('boot');
    assert.equal(launcher.calls.length, 0, `偏好关不得启动 Host（launcher=${launcher.calls.join(',')}）`);
    assert.equal(adapter.calls.length, 0, `偏好关不得发任何请求（adapter=${adapter.calls.join(',')}）`);
    assert.equal(lifecycle.hasControlIntent, false, '偏好关不得建立控制意图');
    assert.equal(lifecycle.processId, null, '偏好关不得留下 Host 进程');
    assert.ok(!logs.some((l) => l.includes('auto-start-applied')), '偏好关不得记录"已启动"');
  });

  // ── S2 开机 + 偏好开：真实起效 ──────────────────────────────────────────────
  await test('S2 偏好开启：开机边界真实启动并对适配机型下发保存曲线', async () => {
    const logs: string[] = [];
    const adapter = new SimAdapter();
    const launcher = new SimLauncher();
    const lifecycle = newLifecycle(adapter, launcher);
    const { env, api } = buildOrchestrator(lifecycle, logs);
    env.preference = true;
    await api.ensureFanAutoStart('boot');
    assert.deepEqual(launcher.calls, ['start'], `开机应恰好启动一次 Host（launcher=${launcher.calls.join(',')}）`);
    assert.deepEqual(adapter.calls, ['handshake', 'open', 'open-events', 'acquire', 'enable'],
      `开机应完成握手→Open→OpenEvents→租约→写入（adapter=${adapter.calls.join(',')}）`);
    assert.equal(lifecycle.phase, 'active', '写入成功后生命周期应处于 active');
    assert.equal(lifecycle.hasControlIntent, true, '写入后必须已有活动控制意图');
    assert.deepEqual(adapter.enabledNodeSets[0], SAVED_CURVE, '下发的必须是保存的 preset 曲线');
    assert.ok(logs.some((l) => l.includes('auto-start-applied') && l.includes('"reason":"boot"')),
      '必须记录 auto-start-applied(boot)');
  });

  // ── S3 开机边界重复触发：只写一次 ──────────────────────────────────────────
  await test('S3 同一 run 重复触发开机边界：只启动/写入一次', async () => {
    const logs: string[] = [];
    const adapter = new SimAdapter();
    const launcher = new SimLauncher();
    const lifecycle = newLifecycle(adapter, launcher);
    const { env, api } = buildOrchestrator(lifecycle, logs);
    env.preference = true;
    await Promise.all([api.ensureFanAutoStart('boot'), api.ensureFanAutoStart('boot')]);
    await api.ensureFanAutoStart('boot');
    assert.deepEqual(launcher.calls, ['start'], `重复开机触发不得二次启动（launcher=${launcher.calls.join(',')}）`);
    assert.equal(adapter.enables, 1, `重复开机触发不得二次写入（enable=${adapter.enables}）`);
  });

  // ── S4 唤醒 + 偏好开 + 无旧意图：先 resume 后自动启动，真实起效 ─────────────
  await test('S4 偏好开启 + 无旧意图：唤醒先 resume(no-work)，再真实启动并下发曲线', async () => {
    const logs: string[] = [];
    const adapter = new SimAdapter();
    const launcher = new SimLauncher();
    const lifecycle = newLifecycle(adapter, launcher);
    const { env, api } = buildOrchestrator(lifecycle, logs);
    env.preference = true;
    // 复刻 App 的唤醒边沿顺序：suspending → resuming → resume-ready(g1)
    lifecycle.setPowerGeneration(1);
    lifecycle.observePowerBoundary('suspending', 1);
    lifecycle.observePowerBoundary('resuming', 1);
    lifecycle.observePowerBoundary('resume-ready', 1);
    await lifecycle.resume(); // 无 native 意图 ⇒ 诚实 no-work
    assert.equal(lifecycle.hasControlIntent, false, 'resume 无意图时不得凭空建立意图');
    // 可观测的 no-work 证据：resume 自身不得产生任何写入（lifecycle 的内部日志走 bridge 自己的 sink，
    // 不经过本文件的注入 logger，因此这里不用日志文本判定）。
    assert.equal(adapter.enables, 0, 'resume 无意图时不得写入');
    const beforeResumeCalls = adapter.calls.length;
    api.setLatestResumeGeneration(1);
    await api.ensureFanAutoStart('resume', 1);
    const afterCalls = adapter.calls.slice(beforeResumeCalls);
    assert.deepEqual(launcher.calls, ['start'], `唤醒自动启动应恰好一次（launcher=${launcher.calls.join(',')}）`);
    assert.deepEqual(afterCalls.filter(call => call !== 'state'), ['handshake', 'resume', 'acquire', 'enable'],
      `唤醒自动启动必须由唯一 Host resume owner 证明重开后再租约→写曲线（calls=${afterCalls.join(',')}；logs=${logs.join(';')}）`);
    assert.deepEqual(adapter.sessionTransitions, ['Open', 'OpenEvents'],
      'resume owner 必须完成 Open→OpenEvents，不能以 handshake 或 Ready 空壳冒充重开');
    assert.equal(lifecycle.phase, 'active', '唤醒自动启动后应处于 active');
    assert.deepEqual(adapter.enabledNodeSets[0], SAVED_CURVE, '唤醒下发的必须是保存曲线');
    assert.ok(logs.some((l) => l.includes('auto-start-applied') && l.includes('"reason":"resume"')),
      '必须记录 auto-start-applied(resume)');
  });

  // ── S5 唤醒 + 已有旧意图：只恢复一次，不重复写 ─────────────────────────────
  await test('S5 偏好开启 + 已有活动意图：唤醒只恢复一次，自动启动不重复写', async () => {
    const logs: string[] = [];
    const adapter = new SimAdapter();
    const launcher = new SimLauncher();
    const lifecycle = newLifecycle(adapter, launcher);
    const { env, api } = buildOrchestrator(lifecycle, logs);
    env.preference = true;
    // 先建立一次活动会话（等价于用户此前手动开启/开机已自动启动）
    await lifecycle.start();
    await lifecycle.apply(SAVED_CURVE);
    assert.equal(lifecycle.hasControlIntent, true, '前置：应已有活动意图');
    // 睡眠 → 唤醒
    lifecycle.setPowerGeneration(2);
    lifecycle.observePowerBoundary('suspending', 2);
    lifecycle.observePowerBoundary('resuming', 2);
    lifecycle.observePowerBoundary('resume-ready', 2);
    const beforeResume = adapter.enables;
    await lifecycle.resume(); // 有意图 ⇒ 重放一次
    const afterResume = adapter.enables;
    assert.equal(afterResume, beforeResume + 1, 'resume 应恰好重放一次曲线');
    api.setLatestResumeGeneration(2);
    await api.ensureFanAutoStart('resume', 2);
    assert.equal(adapter.enables, afterResume, '已有意图时自动启动必须 no-op（不得再写）');
    assert.equal(launcher.calls.filter((c) => c === 'start').length, 1, '已有意图时不得二次启动 Host');
    assert.ok(!logs.some((l) => l.includes('auto-start-applied')), '已有意图时不得记录"自动启动成功"');
  });

  // ── S6 同一唤醒代重复触发：只一次 ──────────────────────────────────────────
  await test('S6 同一唤醒代重复触发：只执行一次事务', async () => {
    const logs: string[] = [];
    const adapter = new SimAdapter();
    const launcher = new SimLauncher();
    const lifecycle = newLifecycle(adapter, launcher);
    const { env, api } = buildOrchestrator(lifecycle, logs);
    env.preference = true;
    lifecycle.setPowerGeneration(3);
    lifecycle.observePowerBoundary('suspending', 3);
    lifecycle.observePowerBoundary('resuming', 3);
    lifecycle.observePowerBoundary('resume-ready', 3);
    await lifecycle.resume();
    api.setLatestResumeGeneration(3);
    await Promise.all([
      api.ensureFanAutoStart('resume', 3),
      api.ensureFanAutoStart('resume', 3),
      api.ensureFanAutoStart('resume', 3),
    ]);
    assert.deepEqual(launcher.calls, ['start'], `同代重复不得二次启动（launcher=${launcher.calls.join(',')}）`);
    assert.equal(adapter.enables, 1, `同代重复不得二次写入（enable=${adapter.enables}）`);
  });

  // ── S7 机型不适配：不伪造成功 ──────────────────────────────────────────────
  await test('S7 机型不适配：记录失败、零写入、不报成功', async () => {
    const logs: string[] = [];
    const adapter = new SimAdapter();
    adapter.handshakeResult = { ok: true, supported: false, deviceClass: '', fanRouteWriteReady: false };
    const launcher = new SimLauncher();
    const lifecycle = newLifecycle(adapter, launcher);
    const { env, api } = buildOrchestrator(lifecycle, logs);
    env.preference = true;
    await api.ensureFanAutoStart('boot');
    assert.equal(adapter.enables, 0, `不适配机型不得写入（enable=${adapter.enables}）`);
    assert.equal(lifecycle.hasControlIntent, false, '不适配机型不得建立控制意图');
    assert.ok(logs.some((l) => l.includes('auto-start-failed') || l.includes('auto-start-blocked')),
      `不适配机型必须留下失败/阻断证据（logs=${logs.join(' | ')}）`);
    assert.ok(!logs.some((l) => l.includes('auto-start-applied')), '不适配机型绝不得记录"自动启动成功"');
  });

  // ── S8 偏好关 + 唤醒：零动作 ───────────────────────────────────────────────
  await test('S8 偏好关闭：唤醒边界同样零动作', async () => {
    const logs: string[] = [];
    const adapter = new SimAdapter();
    const launcher = new SimLauncher();
    const lifecycle = newLifecycle(adapter, launcher);
    const { env, api } = buildOrchestrator(lifecycle, logs);
    env.preference = false;
    lifecycle.setPowerGeneration(4);
    lifecycle.observePowerBoundary('suspending', 4);
    lifecycle.observePowerBoundary('resuming', 4);
    lifecycle.observePowerBoundary('resume-ready', 4);
    await lifecycle.resume();
    api.setLatestResumeGeneration(4);
    await api.ensureFanAutoStart('resume', 4);
    assert.equal(launcher.calls.length, 0, `偏好关时唤醒不得启动 Host（launcher=${launcher.calls.join(',')}）`);
    assert.equal(adapter.enables, 0, `偏好关时唤醒不得写入（enable=${adapter.enables}）`);
  });

  // ── FAN-933：唤醒后「新控制接入」必须先 rearm 再 apply ─────────────────────
  await test('S9 FAN-933 矩阵2：唤醒后无旧意图+偏好开 ⇒ 1×/api/resume → 观察到 Open/OpenEvents → 1×acquire + 1×apply', async () => {
    const logs: string[] = [];
    const adapter = new WakeHostAdapter();
    const launcher = new SimLauncher();
    const lifecycle = await armResidentHostAfterWake(adapter, launcher, 7, false);
    const wakeMark = adapter.calls.length;
    const { env, api } = buildOrchestrator(lifecycle, logs);
    env.preference = true;
    // App 的唤醒顺序：先既有 resume()（无意图 ⇒ 零动作），再自动启动。
    await lifecycle.resume();
    assert.equal(adapter.resumeCalls, 0, 'FAN-927：无活动意图的 resume() 必须零动作（不得调 /api/resume）');
    api.setLatestResumeGeneration(7);
    await api.ensureFanAutoStart('resume', 7);
    const wakeCalls = adapter.calls.slice(wakeMark);
    assert.equal(adapter.resumeCalls, 1, `rearm 必须恰好一次 /api/resume（actual=${adapter.resumeCalls}）`);
    const resumeAt = wakeCalls.indexOf('resume');
    const acquireAt = wakeCalls.indexOf('acquire');
    assert.ok(resumeAt >= 0 && acquireAt > resumeAt,
      `必须先完成 /api/resume 才允许 acquire-control（calls=${wakeCalls.join(',')}）`);
    assert.ok(!wakeCalls.includes('open') && !wakeCalls.includes('open-events'),
      '前端不得直接调 open()/openEvents()——HC 会话重开必须由 Host 的 /api/resume 完成');
    assert.equal(wakeCalls.filter((c) => c === 'acquire').length, 1, '恰好一次 acquire-control');
    assert.equal(wakeCalls.filter((c) => c === 'enable').length, 1, '恰好一次曲线写入');
    assert.deepEqual(adapter.enabledNodeSets.at(-1), SAVED_CURVE, '必须使用保存曲线');
    assert.equal(lifecycle.hasControlIntent, true, '完成后应有活动控制意图');
    assert.ok(logs.some((l) => l.includes('auto-start-applied')), '必须记录自动启动成功');
  });

  await test('S10 FAN-933 矩阵3：手动点击与偏好无关，走同一条 rearm 路径', async () => {
    const adapter = new WakeHostAdapter();
    const launcher = new SimLauncher();
    const lifecycle = await armResidentHostAfterWake(adapter, launcher, 4, false);
    const wakeMark = adapter.calls.length;
    await lifecycle.start();           // 等价于 FanView 的 confirmFanHostBeforeWrite()
    await lifecycle.apply(SAVED_CURVE);
    const wakeCalls = adapter.calls.slice(wakeMark);
    assert.equal(adapter.resumeCalls, 1, `手动接入同样只允许一次 /api/resume（actual=${adapter.resumeCalls}）`);
    assert.equal(wakeCalls.filter((c) => c === 'enable').length, 1, '手动接入应完成一次曲线写入');
  });

  await test('S11 FAN-933 矩阵4：已有活动意图的唤醒仍走既有恢复链，不 rearm、不覆盖曲线', async () => {
    const adapter = new WakeHostAdapter();
    adapter.alreadyOpen = true;        // Host 自己的恢复 owner 已重开 HC
    const launcher = new SimLauncher();
    const lifecycle = await armResidentHostAfterWake(adapter, launcher, 2, true);
    const wakeMark = adapter.calls.length;
    await lifecycle.resume();
    const replayEnables = adapter.calls.slice(wakeMark).filter((c) => c === 'enable').length;
    assert.equal(replayEnables, 1, '既有恢复链应恰好重放一次曲线');
    assert.equal(adapter.resumeCalls, 0, '有活动意图时不得走新控制 rearm（不调 /api/resume）');
    const logs: string[] = [];
    const { env, api } = buildOrchestrator(lifecycle, logs);
    env.preference = true;
    api.setLatestResumeGeneration(2);
    await api.ensureFanAutoStart('resume', 2);
    assert.equal(adapter.resumeCalls, 0, '已有意图时自动启动必须 no-op');
    assert.equal(adapter.calls.slice(wakeMark).filter((c) => c === 'enable').length, replayEnables,
      '不得重复写曲线');
  });

  await test('S12 FAN-933 矩阵5：同代并发进入只允许一个在途 rearm', async () => {
    const adapter = new WakeHostAdapter();
    const launcher = new SimLauncher();
    const lifecycle = await armResidentHostAfterWake(adapter, launcher, 6, false);
    const wakeMark = adapter.calls.length;
    await Promise.all([lifecycle.start(), lifecycle.start(), lifecycle.start()]);
    assert.equal(adapter.resumeCalls, 1, `同代并发只允许一次 /api/resume（actual=${adapter.resumeCalls}）`);
    assert.equal(adapter.calls.slice(wakeMark).filter((c) => c === 'resume').length, 1, '不得重复 /api/resume');
    await lifecycle.start();           // 恢复后再进入：已准入同代，直接沿用控制门
    assert.equal(adapter.resumeCalls, 1, '恢复完成后同代再进入不得再次 rearm');
  });

  await test('S13 FAN-933 矩阵7：恢复不收敛 ⇒ 有界失败、零 acquire、零写入、不报成功', async () => {
    const adapter = new WakeHostAdapter();
    adapter.convergeAfterPolls = Number.MAX_SAFE_INTEGER;   // Host 永远不重开
    const launcher = new SimLauncher();
    const lifecycle = await armResidentHostAfterWake(adapter, launcher, 8, false, 400); // 有界 400ms
    const wakeMark = adapter.calls.length;
    let failure = '';
    try {
      await lifecycle.start();
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    assert.ok(/FAN_RESUME_WAIT_DEADLINE|FAN_RESUME_ADMISSION_/.test(failure),
      `必须给出明确可重试错误（got=${failure}）`);
    const wakeCalls = adapter.calls.slice(wakeMark);
    assert.equal(wakeCalls.filter((c) => c === 'acquire').length, 0, '未恢复不得 acquire-control');
    assert.equal(wakeCalls.filter((c) => c === 'enable').length, 0, '未恢复不得写曲线');
    assert.equal(lifecycle.hasControlIntent, false, '未恢复不得建立控制意图');
    // 「明确重试可重新进入」：让 Host 可收敛后再点一次即应成功（此时 rearm 探测到已可接管，
    // 本就该 no-op，不再发第二条 /api/resume）。
    adapter.convergeAfterPolls = 1;
    const retryGate = await lifecycle.start();
    assert.equal(retryGate.allowed, true, '明确重试应能重新进入并放行');
    await lifecycle.apply(SAVED_CURVE);
    assert.equal(adapter.calls.slice(wakeMark).filter((c) => c === 'enable').length, 1,
      '重试成功后应完成一次曲线写入');
    assert.ok(adapter.resumeCalls <= 2, `重试不得造成请求风暴（resumeCalls=${adapter.resumeCalls}）`);
  });

  await test('S14 FAN-933 矩阵1：偏好关 + 唤醒 ⇒ 零 /api/resume、零写入', async () => {
    const adapter = new WakeHostAdapter();
    const launcher = new SimLauncher();
    const lifecycle = await armResidentHostAfterWake(adapter, launcher, 9, false);
    const wakeMark = adapter.calls.length;
    const logs: string[] = [];
    const { env, api } = buildOrchestrator(lifecycle, logs);
    env.preference = false;
    await lifecycle.resume();
    api.setLatestResumeGeneration(9);
    await api.ensureFanAutoStart('resume', 9);
    const wakeCalls = adapter.calls.slice(wakeMark);
    assert.equal(adapter.resumeCalls, 0, '偏好关：不得发 /api/resume');
    assert.equal(wakeCalls.filter((c) => c === 'enable').length, 0, '偏好关：不得写曲线');
    assert.equal(lifecycle.hasControlIntent, false, '偏好关：不得建立控制意图');
  });

  await test('S15 未确认 native resume-ready：自动启动不得伪造恢复写权', async () => {
    const logs: string[] = [];
    const adapter = new SimAdapter();
    const launcher = new SimLauncher();
    const lifecycle = newLifecycle(adapter, launcher, 200);
    const { env, api } = buildOrchestrator(lifecycle, logs);
    env.preference = true;
    lifecycle.setPowerGeneration(1);
    lifecycle.observePowerBoundary('suspending', 1);
    lifecycle.observePowerBoundary('resuming', 1);
    api.setLatestResumeGeneration(1);
    await api.ensureFanAutoStart('resume', 1);
    // A saved preference may claim control after public wake admission.
    // Without that admission it cannot launch a Host or request device resume.
    assert.equal(launcher.calls.length, 0, '未确认唤醒不得启动宿主');
    assert.equal(adapter.calls.filter(c => c === 'resume').length, 0, '未确认唤醒不得请求设备恢复');

    assert.equal(adapter.calls.filter(c => c === 'acquire').length, 0, '未确认唤醒不得取租约');
    assert.equal(adapter.enables, 0, '未确认唤醒不得写曲线');
    assert.ok(!logs.some(l => l.includes('auto-start-applied')), '未确认唤醒不得报成功');
  });

  // An enabled preference requests control with the same recovery authority as
  // a click. The first automatic transaction must carry the saved curve through
  // the real supported route; no second event or explicit manual retry is used.
  for (const reason of ['boot', 'resume'] as const) for (const shape of ['resident-fault', 'adopted-half-open', 'adopted-empty'] as const)
    await test(`AUTO-OWNER ${reason} enabled preference recovers ${shape} on its first request`, async () => {
      const adapter = new AutomaticRecoveryHost(), launcher = new AutomaticRecoveryLauncher(adapter, shape !== 'resident-fault');
      const lifecycle = newLifecycle(adapter, launcher, 500, reason === 'boot' ? 16860 : 0);
      if (shape === 'resident-fault') {
        await lifecycle.start(); // Resident identity only: no prior curve/control intent.
        adapter.stateName = 'FaultLocked'; adapter.opened = adapter.events = false;
      } else {
        assert.equal(lifecycle.processId, null);
        adapter.powerState = 'Unknown';
        if (shape === 'adopted-half-open') {
          adapter.opened = true; adapter.stateName = 'Open'; adapter.overrideState = { hardwareWritesObserved: true };
        }
      }
      const logs: string[] = [], { env, api } = buildOrchestrator(lifecycle, logs);
      env.preference = true;
      if (reason === 'resume') {
        lifecycle.setPowerGeneration(6); lifecycle.observePowerBoundary('suspending', 6);
        lifecycle.observePowerBoundary('resuming', 6); lifecycle.observePowerBoundary('resume-ready', 6);
        await lifecycle.resume(); api.setLatestResumeGeneration(6);
      }
      assert.equal(lifecycle.hasControlIntent, false, 'only the automatic preference supplies this control request');
      await api.ensureFanAutoStart(reason, reason === 'resume' ? 6 : 0);
      const expectedOwner = shape === 'adopted-empty' ? 1 : 2;
      assert.equal(adapter.enables, 1, 'the first authorized automatic call must actually write');
      assert.equal(env.autoStartInputs.length, 1);
      assert.equal(env.autoStartInputs[0]?.manualRecovery, true, 'the extracted production auto request must actually dispatch authorized recovery');
      assert.equal(env.autoStartInputs[0]?.publishedWakeGeneration, reason === 'resume' ? 6 : undefined,
        'Host repair can use manual startup mechanics, but resume supplies its public generation');
      assert.deepEqual(adapter.enabledNodeSets, [SAVED_CURVE]); assert.deepEqual(env.autoApplyInputs, [SAVED_CURVE]);
      assert.deepEqual(adapter.enabledOwners, [expectedOwner]); assert.deepEqual(adapter.eventsOwners, [expectedOwner]);
      assert.equal(adapter.calls.includes('resume'), false, 'an empty or zero-receipt shell has no resume result to invent');
      if (shape === 'adopted-empty') {
        assert.deepEqual(launcher.calls, ['start']); assert.deepEqual(adapter.closedOwners, []);
      } else {
        assert.deepEqual(adapter.closedOwners, [1]); assert.deepEqual(launcher.calls, ['start', 'stop', 'start']);
        assert(adapter.trace.indexOf('1:close') < adapter.trace.indexOf('1:exit'));
        assert(adapter.trace.indexOf('1:exit') < adapter.trace.indexOf('2:launch'));
        assert(adapter.trace.indexOf('2:launch') < adapter.trace.indexOf('2:events'));
      }
      assert(adapter.trace.indexOf(expectedOwner + ':events') < adapter.trace.indexOf(expectedOwner + ':enable'));
      assert.equal(lifecycle.hasControlIntent, true); assert.equal(lifecycle.phase, 'active'); assert(lifecycle.currentLease);
      assert.ok(logs.some(log => log.includes('auto-start-applied') && log.includes('"reason":"' + reason + '"')));
      observations.push({ reason, shape, enabledOwners: adapter.enabledOwners, closedOwners: adapter.closedOwners, trace: adapter.trace });
    });
  const autoPhases = { boot: ['read-1', 'start', 'read-2'], resume: ['read-1', 'read-2', 'start', 'read-3'] } as const;
  for (const reason of ['boot', 'resume'] as const) for (const phase of autoPhases[reason]) for (const action of ['disable', 'close', 'manual-curve'] as const)
    await test(`AUTO-OWNER ${reason} ${phase} yields to ${action}`, async () => {
      const adapter = new AutoOwnerHost(), launcher = new SimLauncher(), lifecycle = newLifecycle(adapter, launcher, 250);
      const startHost=launcher.start.bind(launcher);launcher.start=async()=>{if(adapter.closed){adapter.closed=false;adapter.opened=adapter.events=false;adapter.lease=null;adapter.stateName="AwaitingControl";adapter.powerState="On";}return startHost();};
      const {env, api} = buildOrchestrator(lifecycle, []); env.preference = true;
      if (reason === 'resume') { lifecycle.setPowerGeneration(1); lifecycle.observePowerBoundary('suspending', 1); lifecycle.observePowerBoundary('resuming', 1); lifecycle.observePowerBoundary('resume-ready', 1); await lifecycle.resume(); api.setLatestResumeGeneration(1); }
      let enter!: () => void, release!: () => void; const entered = new Promise<void>(r => {enter=r;}); const held = new Promise<void>(r => {release=r;});
      let reads=0;env.readPreference=async()=>{const receipt={fanControl:env.preference};reads++;if(phase===`read-${reads}`){enter();await held;}return receipt;};
      const handshake=adapter.handshake.bind(adapter);if(phase==='start')adapter.handshake=async()=>{const receipt=await handshake();enter();await held;return receipt;};
      const automatic=api.ensureFanAutoStart(reason, reason==='resume'?1:0);await entered;
      const manualCurve=SAVED_CURVE.map(n=>({...n,dutyPercent:Math.min(100,n.dutyPercent+4)}));
      const manual=(async()=>{if(action==='manual-curve'){lifecycle.stagePendingControlCurve(manualCurve);await lifecycle.start({manualRecovery:true,reason:'fixture-user-while-autostart-waits'});await lifecycle.apply(manualCurve);}else await lifecycle[action]();})();
      release();await Promise.all([automatic,manual]);
      const beforeRetry=adapter.enables;observations.push({reason,phase,action,autoApplyCalls:env.autoApplyInputs.length,enablesBeforeRetry:beforeRetry,launchesBeforeRetry:launcher.calls.filter(c=>c==='start').length});
      assert.equal(env.autoApplyInputs.length,0,'retired auto-start submitted a new hardware intent');
      if(action==='manual-curve'){assert.equal(adapter.enables,1,'old auto-start duplicated the manual write');assert.deepEqual(adapter.enabledNodeSets.at(-1),manualCurve);}
      else {assert.equal(lifecycle.hasControlIntent,false,'old auto-start revived explicit OFF/Close');assert.equal(adapter.enables,0,'old auto-start wrote after explicit OFF/Close');}
      lifecycle.stagePendingControlCurve(manualCurve);await lifecycle.start({manualRecovery:true,reason:'fixture-current-manual-retry'});await lifecycle.apply(manualCurve);assert.equal(adapter.enables,beforeRetry+1,'next current manual ON was blocked');
    });
  for (const phase of ['read-1','read-2','read-3'] as const) await test(`AUTO-OWNER resume ${phase} retires before a newer ready generation`,async()=>{
    const adapter=new AutoOwnerHost(),launcher=new SimLauncher(),lifecycle=newLifecycle(adapter,launcher,250);const {env,api}=buildOrchestrator(lifecycle,[]);env.preference=true;
    lifecycle.setPowerGeneration(1);lifecycle.observePowerBoundary('suspending',1);lifecycle.observePowerBoundary('resuming',1);lifecycle.observePowerBoundary('resume-ready',1);await lifecycle.resume();api.setLatestResumeGeneration(1);
    let enter!:()=>void,release!:()=>void;const entered=new Promise<void>(r=>{enter=r;}),held=new Promise<void>(r=>{release=r;});let reads=0;
    env.readPreference=async()=>{const receipt={fanControl:true};reads++;if(phase===`read-${reads}`){enter();await held;}return receipt;};
    const automatic=api.ensureFanAutoStart('resume',1);await entered;lifecycle.setPowerGeneration(2);lifecycle.observePowerBoundary('suspending',2);lifecycle.observePowerBoundary('resuming',2);lifecycle.observePowerBoundary('resume-ready',2);await lifecycle.resume();api.setLatestResumeGeneration(2);release();await automatic;
    observations.push({reason:'resume',phase,action:'new-ready-generation',autoApplyCalls:env.autoApplyInputs.length,enables:adapter.enables});assert.equal(env.autoApplyInputs.length,0,'old auto-start rebound itself to a newer wake');assert.equal(adapter.enables,0,'old generation wrote a curve');
  });
  for(const action of ['disable','close'] as const) await test(`AUTO-OWNER queued wake retains its pre-${action} cancellation boundary`,async()=>{
    const adapter=new AutoOwnerHost(),launcher=new SimLauncher(),lifecycle=newLifecycle(adapter,launcher,250);const {env,api}=buildOrchestrator(lifecycle,[]);env.preference=true;
    let enter!:()=>void,release!:()=>void;const entered=new Promise<void>(r=>{enter=r;}),held=new Promise<void>(r=>{release=r;});let reads=0;
    env.readPreference=async()=>{const receipt={fanControl:true};if(++reads===1){enter();await held;}return receipt;};
    const first=api.ensureFanAutoStart('boot');await entered;lifecycle.setPowerGeneration(1);lifecycle.observePowerBoundary('suspending',1);lifecycle.observePowerBoundary('resuming',1);lifecycle.observePowerBoundary('resume-ready',1);await lifecycle.resume();api.setLatestResumeGeneration(1);
    const queued=api.ensureFanAutoStart('resume',1);await lifecycle[action]();release();await Promise.all([first,queued]);
    observations.push({reason:'queued-resume',phase:'before-queue-entry',action,autoApplyCalls:env.autoApplyInputs.length,enables:adapter.enables,launches:launcher.calls.filter(c=>c==='start').length});
    assert.equal(env.autoApplyInputs.length,0,'queued automatic work rebound authority after user cancellation');assert.equal(adapter.enables,0);assert.equal(launcher.calls.filter(c=>c==='start').length,0,'canceled queued work launched a Host');
    const manualCurve=SAVED_CURVE.map(n=>({...n,dutyPercent:Math.min(100,n.dutyPercent+6)}));lifecycle.stagePendingControlCurve(manualCurve);await lifecycle.start({manualRecovery:true,reason:'fixture-manual-after-queued-cancel'});await lifecycle.apply(manualCurve);assert.equal(adapter.enables,1,'next manual ON blocked after retiring queued auto-start');
  });
  await test('DELIVERED-WAKE OFF rejects a late same-wake auto-start and preserves explicit ON and next wake', async () => {
    let hold=false,entered=false,release:(()=>void)|null=null;
    class HeldWakeHost extends AutoOwnerHost {
      override async getState(){const state=await super.getState();if(hold){hold=false;entered=true;await new Promise<void>(r=>release=r);}return state;}
    }
    const adapter=new HeldWakeHost(),launcher=new SimLauncher(),lifecycle=newLifecycle(adapter,launcher,250,1);
    const {env,api}=buildOrchestrator(lifecycle,[]);env.preference=true;
    const flush=async()=>{for(let i=0;i<1000;i++)await Promise.resolve();await api.autoStartSettled();};
    async function wake(generation:number){
      lifecycle.setPowerGeneration(generation);lifecycle.observePowerBoundary('suspending',generation);await adapter.suspend();await lifecycle.suspend();
      lifecycle.observePowerBoundary('resuming',generation);await adapter.resume({generation});lifecycle.observePowerBoundary('resume-ready',generation);api.setLatestResumeGeneration(generation);
    }
    try {
      lifecycle.setPowerGeneration(1);lifecycle.observePowerBoundary('resume-ready',1);await lifecycle.start();await lifecycle.apply(SAVED_CURVE);await wake(2);
      hold=true;api.onFanResumeReady(2);for(let i=0;i<1000&&!entered;i++)await Promise.resolve();assert(entered,'actual original Fan state read must be held');
      const before=adapter.enables;const off=lifecycle.disable();(release as (()=>void)|null)?.();await off;
      api.onFanResumeReady(2);await flush();assert.equal(adapter.enables,before,'late same-wake auto-start resurrected OFF');assert.equal(lifecycle.hasControlIntent,false);
      await lifecycle.start({manualRecovery:true,reason:'explicit-after-old-wake'});await lifecycle.apply(SAVED_CURVE);assert.equal(adapter.enables,before+1,'same-wake explicit ON blocked');
      await lifecycle.disable();await wake(3);api.onFanResumeReady(3);await flush();assert.equal(adapter.enables,before+2,'next actual wake lost configured automatic start');
      observations.push({reason:'delivered-wake-cancellation',sameWakeOffPreserved:true,manualOn:true,nextWakeAutoOn:true,enables:adapter.enables,autoApplyCalls:env.autoApplyInputs.length,actualAppWakeEntry:true});
    } finally {(release as (()=>void)|null)?.();}
  });
  await test('WAKE-BOUNDARY OFF before first F5 keeps ownership until the next actual wake', async () => {
    const adapter=new AutoOwnerHost(),launcher=new SimLauncher(),lifecycle=newLifecycle(adapter,launcher,250,1);
    const {env,api}=buildOrchestrator(lifecycle,[]);env.preference=true;
    const flush=async()=>{for(let i=0;i<1000;i++)await Promise.resolve();await api.autoStartSettled();};
    async function begin(g:number){lifecycle.setPowerGeneration(g);lifecycle.observePowerBoundary('suspending',g);await adapter.suspend();await lifecycle.suspend();api.onPowerResuming(g);}
    async function ready(g:number){await adapter.resume({generation:g});lifecycle.observePowerBoundary('resume-ready',g);api.setLatestResumeGeneration(g);api.onFanResumeReady(g);await flush();}
    lifecycle.setPowerGeneration(1);lifecycle.observePowerBoundary('resume-ready',1);await lifecycle.start();await lifecycle.apply(SAVED_CURVE);
    const before=adapter.enables;await begin(2);await lifecycle.disable();await ready(2);
    assert.equal(adapter.enables,before,'known public wake followed by OFF was overwritten by first F5');assert.equal(lifecycle.hasControlIntent,false);
    await lifecycle.start({manualRecovery:true,reason:'manual-after-public-wake-off'});await lifecycle.apply(SAVED_CURVE);assert.equal(adapter.enables,before+1,'same-wake manual ON blocked');
    await lifecycle.disable();await begin(3);await ready(3);assert.equal(adapter.enables,before+2,'future actual wake automatic start blocked');
    observations.push({reason:'public-wake-cancellation',knownResumingBeforeOff:true,firstFanReadyAfterOff:true,manualOn:true,nextWakeAutoOn:true,enables:adapter.enables});
  });
  await test('PUBLIC-READY automatic preference survives a missing Fan-only notification and preserves OFF', async () => {
    class PublicReadyReceiptHost extends AutoOwnerHost {
      private active: readonly FanNode[] | null = null;
      override snapshot(): FanState { const result=super.snapshot();return {...result,activeCurve:this.active,hardwareWrites:!!this.active,hardwareWritesEnabled:!!this.active,hardwareWritesObserved:!!this.active,lastControlWriteEvidence:'transported'}; }
      override async enable(nodes?:readonly FanNode[]) {this.active=nodes?.map(n=>({...n}))??null;return super.enable(nodes);}
      override async disable(){this.active=null;return super.disable();}
      override async suspend(){this.active=null;return super.suspend();}
      override async close(){this.active=null;return super.close();}
    }
    for (const variant of ['enabled', 'disabled', 'off-in-flight'] as const) {
      const adapter=new PublicReadyReceiptHost(),launcher=new SimLauncher(),lifecycle=newLifecycle(adapter,launcher,250,1);
      const {env,api}=buildOrchestrator(lifecycle,[]);env.preference=variant!=='disabled';
      const flush=async()=>{for(let i=0;i<1000;i++)await Promise.resolve();await api.autoStartSettled();};
      lifecycle.setPowerGeneration(1);lifecycle.observePowerBoundary('resume-ready',1);await lifecycle.start();
      lifecycle.setPowerGeneration(2);lifecycle.observePowerBoundary('suspending',2);await adapter.suspend();await lifecycle.suspend();
      api.onPowerResuming(2);await adapter.resume({generation:2});lifecycle.observePowerBoundary('resumed',2);api.setLatestResumeGeneration(2);
      api.requestFanCommittedResume(2);if(variant==='off-in-flight')await lifecycle.disable();await flush();
      assert.equal(adapter.enables,variant==='enabled'?1:0,'public-only committed wake must consume the enabled preference without overwriting OFF');
      api.requestFanCommittedResume(2);api.onFanResumeReady(2);await flush();assert.equal(adapter.enables,variant==='enabled'?1:0,'duplicate notification rewrote or revived the same request');
      if(variant==='enabled'){await lifecycle.disable();api.requestFanCommittedResume(2);api.onFanResumeReady(2);await flush();assert.equal(adapter.enables,1,'explicit OFF after recovery was overwritten');}
      await lifecycle.close();observations.push({reason:'public-ready-auto',variant,enables:adapter.enables,manualClicks:0,fanOnlyEventsBeforeFirstResult:0});
    }
  });
  await test('PUBLIC-READY cannot manufacture current Fan readiness', async () => {
    const ready = { known: true, phase: 'ready', generation: 1, hardwareWritesAllowed: true,
      inputReady: true, resumeReady: true, hibernateAvailable: false, notificationPending: false } as const;
    for (const variant of ['pending', 'suspended', 'newer'] as const) {
      let native: import('@/bridge/api').PowerLifecycleState = ready;
      const adapter = new AutoOwnerHost(), launcher = new SimLauncher();
      const lifecycle = newLifecycle(adapter, launcher, 250, 1, async () => native);
      const {api} = buildOrchestrator(lifecycle, []);
      const flush = async () => { for (let i = 0; i < 1000; i++) await Promise.resolve(); await api.autoStartSettled(); };
      lifecycle.stagePendingControlCurve(SAVED_CURVE);
      await lifecycle.start({manualRecovery:true, reason:'fixture-initial-user-control'});
      await lifecycle.apply(SAVED_CURVE);
      const before = adapter.enables;
      lifecycle.setPowerGeneration(2);
      lifecycle.observePowerBoundary('suspending',2);
      await adapter.suspend(); await lifecycle.suspend();
      api.onPowerResuming(2);
      lifecycle.observePowerBoundary('resumed',2); api.setLatestResumeGeneration(2);
      native = { ...ready, generation: variant==='newer'?3:2, phase: variant==='suspended'?'suspending':'ready',
        resumeReady: variant==='newer', hardwareWritesAllowed: variant==='newer', notificationPending: variant==='pending' };
      try {
        api.requestFanCommittedResume(2); await flush();
        assert.notEqual(lifecycle.coordinatorSnapshot.wakeReadyGeneration, 2, `${variant}: public Ready granted unconfirmed Fan F5`);
        assert.equal(adapter.enables, before, `${variant}: unconfirmed Fan F5 replayed the curve`);
        native = {...ready,generation:2}; await adapter.resume({generation:2});
        api.onFanResumeReady(2); await flush();
        assert.equal(lifecycle.coordinatorSnapshot.wakeReadyGeneration, 2, `${variant}: a valid Fan confirmation did not recover`);
        assert.equal(adapter.enables, before+1, `${variant}: the retained curve must recover once`);
        api.onFanResumeReady(2); api.requestFanCommittedResume(2); await flush();
        assert.equal(adapter.enables, before+1, `${variant}: a duplicate triggered another replay`);
        observations.push({reason:'public-ready-needs-fan-confirmation',variant,retainedCurveRecovered:true});
      } finally { await lifecycle.close(); }
    }
  });
  await test('FAN-PUBLIC-ERROR a pre-admission exception retains only current bounded handoffs', async () => {
    for (const variant of ['scoped-commit', 'public-ready', 'off', 'next-wake', 'already-admitted'] as const) {
      const adapter = new AutoOwnerHost();
      const pending = { phase: 'suspended', generation: 2, hardwareWritesAllowed: false,
        notificationPending: false, observedNotificationSequence: 9, publicationRevision: 19, suspendSerial: 5 } as const;
      let reads = 0;
      const errors: string[] = [];
      const lifecycle = newLifecycle(adapter, new SimLauncher(), 250, 1, () => {
        ++reads;
        return Promise.resolve({ phase: 'ready', generation: lifecycle.coordinatorSnapshot.powerGeneration,
          hardwareWritesAllowed: true, resumeReady: true, inputReady: true, hibernateAvailable: false });
      });
      const { api } = buildOrchestrator(lifecycle, errors);
      const flush = async () => { for (let i = 0; i < 1000; ++i) await Promise.resolve(); await api.autoStartSettled(); };
      lifecycle.setPowerGeneration(1); lifecycle.observePowerBoundary('resume-ready', 1);
      await lifecycle.start(); await lifecycle.apply(SAVED_CURVE);
      lifecycle.setPowerGeneration(3); lifecycle.observePowerBoundary('suspending', 3);
      await adapter.suspend(); await lifecycle.suspend(); await adapter.resume({ generation: 3 });
      api.observePublicReady(pending);
      const before = reads, writes = adapter.enables;
      if (variant === 'already-admitted') {
        lifecycle.resume = async () => { throw new Error('fixture post-admission wake exception'); };
      } else {
        // Underlying IPC failures are already normalized to null. Inject the
        // exceptional rejection at the admission boundary of the real lifecycle.
        const readKey = 'readPowerSnapshotForSynchronization';
        const originalRead = Reflect.get(lifecycle, readKey);
        assert.equal(typeof originalRead, 'function');
        Reflect.set(lifecycle, readKey, () => {
          Reflect.set(lifecycle, readKey, originalRead);
          ++reads;
          return Promise.reject(new Error('fixture pre-admission wake exception'));
        });
      }
      api.onFanResumeReady(3);
      assert.equal(reads, before + 1, 'first read must fail inside the real lifecycle before delivery');
      if (variant !== 'public-ready') api.requestFanCommittedResume(3);
      let retiredReads = reads;
      if (variant === 'public-ready') api.observePublicReady({ ...pending, phase: 'ready', hardwareWritesAllowed: true, publicationRevision: 20 });
      if (variant === 'off') { const off = lifecycle.disable(); retiredReads = reads; await off; }
      if (variant === 'next-wake') { lifecycle.setPowerGeneration(4); lifecycle.observePowerBoundary('suspending', 4); }
      await flush();
      const current = variant === 'scoped-commit' || variant === 'public-ready';
      assert.equal(adapter.enables, writes + Number(current), `${variant}: exceptional wake must neither lose a current receipt nor replay a retired intent; ${JSON.stringify({ reads, before, errors, scope: lifecycle.coordinatorSnapshot })}`);
      if (!current) assert.equal(reads, retiredReads, `${variant}: retired request must not read again`);
      const failure = variant === 'already-admitted' ? 'post-admission' : 'pre-admission';
      assert.equal(errors.filter(message => message.includes(`fixture ${failure} wake exception`)).length, 1);
      if (variant === 'already-admitted') assert.equal(lifecycle.coordinatorSnapshot.wakeReadyGeneration, 3);
      await lifecycle.close();
    }
  });
  await test('FAN-PUBLIC-RETRY one newer public admission continues the refused physical wake', async () => {
    for (const variant of ['public-before-denial', 'redelivery-before-denial', 'public-after-denial', 'off-before-public', 'new-fan-sleep', 'new-public-sleep', 'second-denial', 'serial-redelivery-commit', 'serial-redelivery-public-ready', 'serial-redelivery-off', 'unconfirmed-newer-hint', 'coalesced-suspend-serial'] as const) {
      const adapter = new AutoOwnerHost(), launcher = new SimLauncher();
      const pending = { phase: 'ready', generation: 2, hardwareWritesAllowed: false,
        notificationPending: true, observedNotificationSequence: 9, publicationRevision: 19, suspendSerial: 5 } as const;
      const ready = { ...pending, hardwareWritesAllowed: true, notificationPending: false, publicationRevision: 20 };
      const serialOnly = variant === 'coalesced-suspend-serial';
      const newReady = serialOnly ? { ...ready, suspendSerial: ready.suspendSerial + 1 } : ready;
      let native: import('@/bridge/api').PowerLifecycleState = { phase: 'ready', generation: 1,
        hardwareWritesAllowed: true, resumeReady: true, inputReady: true, hibernateAvailable: false };
      let reads = 0, hold: Promise<void> | null = null, release!: () => void;
      const lifecycle = newLifecycle(adapter, launcher, 250, 1, async () => {
        ++reads;
        const captured = native, wait = hold;
        hold = null;
        if (wait) await wait;
        return captured;
      });
      const { api } = buildOrchestrator(lifecycle, []);
      const flush = async () => { for (let i = 0; i < 1000; ++i) await Promise.resolve(); await api.autoStartSettled(); };
      lifecycle.setPowerGeneration(1); lifecycle.observePowerBoundary('resume-ready', 1);
      await lifecycle.start(); await lifecycle.apply(SAVED_CURVE);
      lifecycle.setPowerGeneration(3); lifecycle.observePowerBoundary('suspending', 3);
      await adapter.suspend(); await lifecycle.suspend(); await adapter.resume({ generation: 3 });
      const initialWrites = adapter.enables;
      native = { ...native, phase: 'resuming', generation: 3, hardwareWritesAllowed: false, notificationPending: true, resumeReady: false };
      api.observePublicReady(variant === 'redelivery-before-denial' || serialOnly ? ready : pending);
      const held = variant === 'public-before-denial' || variant === 'redelivery-before-denial';
      if (held) hold = new Promise<void>(r => { release = r; });
      const before = reads;
      api.onFanResumeReady(3); await flush();
      assert.equal(reads, before + 1, 'first delivery must perform one real Fan snapshot read');
      if (held) {
        for (let duplicate = 0; duplicate < 8; ++duplicate) api.onFanResumeReady(3);
        await flush();
        assert.equal(reads, before + 1, 'duplicate private wake opened parallel Native reads');
      }
      assert.equal(adapter.enables, initialWrites, 'pending public context must not replay the curve');
      if (variant === 'serial-redelivery-commit' || variant === 'serial-redelivery-public-ready' || variant === 'serial-redelivery-off') {
        for (let duplicate = 0; duplicate < 8; ++duplicate) { api.onFanResumeReady(3); await flush(); }
        assert.equal(reads, before + 2, 'settled raw redeliveries share one additional Fan read');
        assert.equal(adapter.enables, initialWrites, 'denied raw redeliveries cannot replay the curve');
        const cancelled = variant === 'serial-redelivery-off';
        if (cancelled) await lifecycle.disable();
        const beforePublic = reads;
        native = { ...native, phase: 'ready', hardwareWritesAllowed: true, notificationPending: false, resumeReady: true };
        if (variant !== 'serial-redelivery-commit') api.observePublicReady(ready);
        if (variant !== 'serial-redelivery-public-ready') api.requestFanCommittedResume(3);
        await flush();
        assert.equal(adapter.enables, initialWrites + Number(!cancelled), `${variant}: public continuation respects the original control intent`);
        if (cancelled) assert.equal(reads, beforePublic, 'OFF retires both forms of public handoff');
        await lifecycle.close();
        observations.push({ reason: 'fan-public-ready-continuation', variant, cancelled, continued: !cancelled });
        continue;
      }
      if (variant === 'unconfirmed-newer-hint') {
        api.onFanResumeReady(4); await flush();
        assert.equal(lifecycle.coordinatorSnapshot.powerGeneration, 3, 'unconfirmed hint must not move the Fan generation');
        assert.equal(adapter.enables, initialWrites, 'unconfirmed hint must not replay the curve');
      }
      if (variant === 'off-before-public') await lifecycle.disable();
      if (variant === 'new-fan-sleep') { lifecycle.setPowerGeneration(4); lifecycle.observePowerBoundary('suspending', 4); }
      if (variant !== 'second-denial') native = { ...native, phase: 'ready', hardwareWritesAllowed: true, notificationPending: false, resumeReady: true };
      const beforeReady = reads;
      if (variant !== 'redelivery-before-denial') api.observePublicReady(variant === 'new-public-sleep' ? { ...newReady, generation: 4 } : newReady);
      release?.(); await flush();
      const cancelled = variant === 'off-before-public' || variant === 'new-fan-sleep' || variant === 'new-public-sleep';
      const shouldContinue = !cancelled && variant !== 'second-denial';
      assert.equal(adapter.enables, initialWrites + (shouldContinue ? 1 : 0), `${variant}: newer public Ready must continue the same private wake exactly once`);
      if (cancelled) assert.equal(reads, beforeReady, 'a cancelled request must not reread the Fan snapshot');
      if (variant === 'second-denial') assert.equal(reads, beforeReady + 1, 'a second rejection consumes the one Fan continuation');
      const settledReads = reads;
      const published = variant === 'new-public-sleep' ? { ...newReady, generation: 4 } : newReady;
      api.observePublicReady(published); api.observePublicReady({ ...published, publicationRevision: 21 }); await flush();
      if (shouldContinue || variant === 'second-denial') {
        for (let duplicate = 0; duplicate < 8; ++duplicate) api.onFanResumeReady(3);
        await flush();
        if (variant === 'second-denial') {
          api.onFanResumeReady(3);
          await flush();
          assert.equal(adapter.enables, initialWrites, 'denied duplicate must not replay the curve');
        }
      }
      assert.equal(reads, settledReads, 'duplicate or later Ready must not allocate a second continuation');
      if (variant === 'second-denial') {
        native = { ...native, phase: 'ready', hardwareWritesAllowed: true, notificationPending: false, resumeReady: true };
        api.requestFanCommittedResume(3); await flush();
        assert(reads > settledReads, 'first scoped public commit must still read the Native fact');
        assert.equal(adapter.enables, initialWrites + 1, 'first scoped public commit can recover the denied hint');
        const committedReads = reads;
        api.requestFanCommittedResume(3); api.onFanResumeReady(3); await flush();
        assert.equal(reads, committedReads, 'confirmed same-wake delivery must not reopen admission');
        assert.equal(adapter.enables, initialWrites + 1, 'confirmed same-wake delivery must not replay again');
        lifecycle.setPowerGeneration(4); lifecycle.observePowerBoundary('suspending', 4);
        await adapter.suspend(); await lifecycle.suspend(); await adapter.resume({ generation: 4 });
        native = { ...native, generation: 4 };
        api.onFanResumeReady(4); await flush();
        assert.equal(adapter.enables, initialWrites + 2, 'next wake must not inherit the denied generation budget');
      }
      await lifecycle.close();
      observations.push({ reason: 'fan-public-ready-continuation', variant, cancelled, continued: adapter.enables > initialWrites });
    }
  });
  await test('AUTO-GENERATION new wake does not inherit a retired preflight and old boot never adopts the new wake', async () => {
    for (const reason of ['boot','resume'] as const) {
      const adapter=new AutoOwnerHost(),launcher=new SimLauncher(),lifecycle=newLifecycle(adapter,launcher,250,1);
      const {env,api}=buildOrchestrator(lifecycle,[]);env.preference=true;
      lifecycle.setPowerGeneration(1);lifecycle.observePowerBoundary('resume-ready',1);api.setLatestResumeGeneration(1);
      let release!:()=>void,enter!:()=>void;const held=new Promise<void>(r=>release=r),entered=new Promise<void>(r=>enter=r);let reads=0;
      env.readPreference=async()=>{if(++reads===1){enter();await held;}return{fanControl:true};};
      const old=api.ensureFanAutoStart(reason,reason==='resume'?1:0);await entered;let current:Promise<void>|null=null;
      try {
        lifecycle.setPowerGeneration(2);lifecycle.observePowerBoundary('suspending',2);lifecycle.observePowerBoundary('resuming',2);lifecycle.observePowerBoundary('resume-ready',2);api.setLatestResumeGeneration(2);
        let completed=false;current=api.ensureFanAutoStart('resume',2).then(()=>{completed=true;});
        for(let i=0;i<1000;i++)await Promise.resolve();
        assert(completed,'current wake is chained behind a retired automatic preflight');assert.equal(adapter.enables,1);assert.equal(env.autoApplyInputs.length,1);
        const after=adapter.enables;release();await old;await current;assert.equal(adapter.enables,after,'late old preflight adopted the new wake');
        observations.push({reason:'auto-generation-handoff',oldReason:reason,newGeneration:2,currentCompletedWhileOldReadHeld:completed,enables:adapter.enables,reads});
      } finally {release();await old;await current;await lifecycle.close();}
    }
    const adapter=new AutoOwnerHost(),launcher=new SimLauncher(),lifecycle=newLifecycle(adapter,launcher,250,1);const {env,api}=buildOrchestrator(lifecycle,[]);env.preference=true;
    lifecycle.setPowerGeneration(1);lifecycle.observePowerBoundary('resume-ready',1);api.setLatestResumeGeneration(1);
    let release!:()=>void,enter!:()=>void;const held=new Promise<void>(r=>release=r),entered=new Promise<void>(r=>enter=r);let reads=0;
    env.readPreference=async()=>{if(++reads===1){enter();await held;}return{fanControl:true};};const oldBoot=api.ensureFanAutoStart('boot');await entered;
    lifecycle.setPowerGeneration(2);lifecycle.observePowerBoundary('suspending',2);lifecycle.observePowerBoundary('resuming',2);lifecycle.observePowerBoundary('resume-ready',2);api.setLatestResumeGeneration(2);
    release();await oldBoot;assert.equal(adapter.enables,0,'old boot preflight may not inherit a later Native wake');await lifecycle.close();
    observations.push({reason:'auto-old-boot-retired',enables:adapter.enables,launches:launcher.calls.filter(c=>c==='start').length});
    const sameHost=new AutoOwnerHost(),sameLauncher=new SimLauncher(),same=newLifecycle(sameHost,sameLauncher,250,1),s=buildOrchestrator(same,[]);s.env.preference=true;
    same.setPowerGeneration(1);same.observePowerBoundary('resume-ready',1);s.api.setLatestResumeGeneration(1);
    let sameRelease!:()=>void,sameEnter!:()=>void;const sameHeld=new Promise<void>(r=>sameRelease=r),sameEntered=new Promise<void>(r=>sameEnter=r);let sameReads=0;
    s.env.readPreference=async()=>{if(++sameReads===1){sameEnter();await sameHeld;}return{fanControl:true};};
    const sameBoot=s.api.ensureFanAutoStart('boot');await sameEntered;const sameWake=s.api.ensureFanAutoStart('resume',1);for(let i=0;i<100;i++)await Promise.resolve();
    assert.equal(sameHost.enables,0,'same-generation work must retain serialization');sameRelease();await Promise.all([sameBoot,sameWake]);assert.equal(sameHost.enables,1,'same-generation boot and wake duplicated control');await same.close();
    observations.push({reason:'same-generation-serialized',enables:sameHost.enables});

  });
  await test('AUTO-COLD initial native synchronization preserves configured boot control', async () => {
    const adapter=new AutoOwnerHost(),launcher=new SimLauncher(),lifecycle=newLifecycle(adapter,launcher,250,1),{env,api}=buildOrchestrator(lifecycle,[]);env.preference=true;
    assert.equal(lifecycle.coordinatorSnapshot.powerGeneration,0,'begin at actual uninitialized frontend generation');
    await api.ensureFanAutoStart('boot');assert.equal(lifecycle.coordinatorSnapshot.powerGeneration,1,'ordinary native synchronization must occur');
    assert.equal(adapter.enables,1,'initial Native generation sync was mistaken for a later sleep transition');assert.deepEqual(adapter.enabledNodeSets,[SAVED_CURVE]);await lifecycle.close();
    observations.push({reason:'initial-native-generation',before:0,after:1,enables:adapter.enables});
  });
  const ok = cases.length > 0 && cases.every(c => c.ok);
  if (!cases.length) console.error('No fan auto-start case matched YMCC_FAN_AUTO_CASE');
  console.log(JSON.stringify({ok,checks:cases.length,cases,observations,hardwareCalls:0,scope:'extracted production App fan auto-start function + real FanHostLifecycle/coordinator, inert settings/native/adapter/launcher; no App mount, Steam/device/OS sleep/CPU benchmark'}));
  if (!ok) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
  process.exit(1);
});

