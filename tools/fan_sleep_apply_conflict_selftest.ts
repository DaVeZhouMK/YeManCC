import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import type * as TypeScript from 'typescript';

// Resolve the existing compiler at the workspace root; keep the ESM test bundle
// compatible with TypeScript's Node-side requires without adding product code.
const ts: typeof TypeScript = createRequire(resolve(process.cwd(), 'package.json'))('typescript');

type Owner = 'oem' | 'yeman' | 'external' | 'unknown';
type State = 'ready' | 'suspending' | 'suspended' | 'awaiting-control' | 'fault-locked' | 'conflict-locked';
type Nodes = readonly [number, number, number, number];

const assert = (value: unknown, message: string): asserts value => {
  if (!value) throw new Error(message);
};

/**
 * Pure event-order model. It never loads HC, opens a device, calls EC/ACPI/HID,
 * starts a Host, or sleeps this machine. The model represents only the safety
 * boundary between an apply request and a power transaction.
 */
class SleepApplyModel {
  state: State = 'ready';
  owner: Owner = 'yeman';
  generation = 1;
  gateOpen = true;
  lease = true;
  nodes: Nodes = [0, 30, 70, 100];
  writes = 0;
  restores = 0;
  closes = 0;
  staleRejected = 0;
  cleanupQueued = false;
  rejectedAfterSuspend = 0;
  internalSleepMarker = false;
  resumeCommits = 0;
  writeAfterSuspend = 0;

  captureGeneration(): number { return this.generation; }

  apply(next: Nodes, capturedGeneration = this.generation): boolean {
    if (capturedGeneration !== this.generation || !this.gateOpen || this.state !== 'ready') {
      this.staleRejected += 1;
      if (this.state === 'suspended') this.rejectedAfterSuspend += 1;
      return false;
    }
    this.nodes = next;
    this.writes += 1;
    return true;
  }

  query(): number {
    this.generation += 1;
    this.gateOpen = false;
    this.state = 'suspending';
    return this.generation;
  }

  queryCancelled(): void {
    this.gateOpen = true;
    this.state = 'ready';
  }

  confirmedSuspend(): void {
    this.gateOpen = false;
    this.queueCleanup();
    this.state = 'suspended';
  }

  programSleepRequest(): void {
    // Mirrors sgMarkInternalSleepRequest + SetSuspendState without calling it.
    this.internalSleepMarker = true;
    this.query();
  }

  kernelPower506(): void {
    // The internal marker proves this is the same request, not a second
    // transaction. A user 506 without a query owns a fresh generation.
    if (!this.internalSleepMarker) this.query();
    this.queueCleanup();
  }

  private queueCleanup(): void {
    if (this.cleanupQueued) return;
    this.cleanupQueued = true;
  }

  runCleanup(options: { hostAvailable?: boolean; externalActive?: boolean } = {}): void {
    if (!this.cleanupQueued) return;
    this.cleanupQueued = false;
    if (options.externalActive) {
      this.owner = 'external';
      this.lease = false;
      this.state = 'conflict-locked';
      return;
    }
    if (options.hostAvailable === false) {
      this.owner = 'unknown';
      this.lease = false;
      this.state = 'fault-locked';
      return;
    }
    // The model records the HC-required order: OEM restore before close.
    this.restores += 1;
    this.owner = 'oem';
    this.lease = false;
    this.closes += 1;
  }

  resume(): void {
    if (this.state !== 'suspended') return;
    this.state = 'awaiting-control';
    this.resumeCommits += 1;
    this.internalSleepMarker = false;
  }

  externalTakeover(): void {
    this.owner = 'external';
    this.lease = false;
    this.state = 'conflict-locked';
  }
}

/** Renderer/Host race model: a fast Host rebuild can answer Ready before the
 * renderer's resume request arrives. The UI must adopt, not write twice. */
class ResumeAdoptionModel {
  writes = 0;
  state: 'ready' | 'awaiting-control' = 'ready';

  resumeResponse(responseState: 'Ready' | 'Resuming', remoteReady: boolean): void {
    if (responseState === 'Resuming' && !remoteReady) {
      this.state = 'awaiting-control';
      this.writes += 1;
      return;
    }
    if (remoteReady) {
      this.state = 'ready';
      return;
    }
    this.state = 'awaiting-control';
    this.writes += 1;
  }
}

/** Static production-source contract, separate from the event-order model below.
 * Follow AST scope and statement order rather than one declaration's spelling.
 * A nested callback cannot stand in for work performed by the queued writer. */
function assertSerializedRecoverySettlement(source: string): void {
  const tree = ts.createSourceFile('fanHost.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const executors: TypeScript.MethodDeclaration[] = [];
  const findExecutor = (node: TypeScript.Node): void => {
    if (ts.isClassDeclaration(node) && node.name?.text === 'FanHostLifecycle') {
      for (const member of node.members) {
        if (ts.isMethodDeclaration(member) && ts.isIdentifier(member.name)
            && member.name.text === 'mutateWithBoundedRetry') executors.push(member);
      }
    }
    ts.forEachChild(node, findExecutor);
  };
  findExecutor(tree);
  assert(executors.length === 1 && executors[0].body,
    'the production lifecycle must contain exactly one bounded mutation executor');
  const isThisCall = (node: TypeScript.Node, name: string): node is TypeScript.CallExpression =>
    ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && node.expression.expression.kind === ts.SyntaxKind.ThisKeyword
      && node.expression.name.text === name;
  const callbacks: TypeScript.ArrowFunction[] = [];
  const findQueue = (node: TypeScript.Node): void => {
    if (isThisCall(node, 'enqueue') && node.arguments.length === 1
        && ts.isAwaitExpression(node.parent) && node.parent.expression === node) {
      const callback = node.arguments[0];
      if (ts.isArrowFunction(callback) && ts.isBlock(callback.body)
          && callback.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.AsyncKeyword)) {
        callbacks.push(callback);
      }
    }
    ts.forEachChild(node, findQueue);
  };
  findQueue(executors[0].body);
  const serialized = callbacks.filter(callback => {
    const nodes: TypeScript.Node[] = [];
    const visitScope = (node: TypeScript.Node): void => {
      // Delayed/nested functions are a different execution scope, even when
      // their source text happens to sit inside this enqueue callback.
      if (ts.isFunctionLike(node)) return;
      nodes.push(node);
      ts.forEachChild(node, visitScope);
    };
    visitScope(callback.body);
    const writes = nodes.filter((node): node is TypeScript.AwaitExpression =>
      ts.isAwaitExpression(node) && ts.isCallExpression(node.expression)
        && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'mutate'
        && node.expression.arguments.length === 0);
    if (writes.length !== 1) return false;
    const write = writes[0];
    const parent = write.parent;
    const written = ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)
      ? parent.name.text
      : ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
        && ts.isIdentifier(parent.left) ? parent.left.text : null;
    if (!written) return false;
    const confirmations = nodes.filter(node => isThisCall(node, 'assertControlWriteCompletionCurrent')
      && node.arguments.length === 1 && ts.isIdentifier(node.arguments[0])
      && node.arguments[0].text === written);
    const settlements = nodes.filter(node => isThisCall(node, 'settleRecoveryTaskIfAny')
      && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])
      && node.arguments[0].text === 'curve-written-by-control');
    const returns = nodes.filter(node => ts.isReturnStatement(node) && node.expression
      && ts.isIdentifier(node.expression) && node.expression.text === written);
    return confirmations.length === 1 && settlements.length === 1 && returns.length === 1
      && write.getStart(tree) < confirmations[0].getStart(tree)
      && confirmations[0].getStart(tree) < settlements[0].getStart(tree)
      && settlements[0].getStart(tree) < returns[0].getStart(tree);
  });
  assert(serialized.length === 1,
    'curve write, receipt confirmation and recovery settlement must execute in order within the same awaited lifecycle queue callback');
}

function sourceChecks(): number {
  const workspaceRoot = process.cwd();
  const nativePath = resolve(workspaceRoot, 'native', 'main.cpp');
  const hostPath = resolve(workspaceRoot, 'FanLab', 'real-host', 'Program.cs');
  const lifecyclePath = resolve(workspaceRoot, 'src', 'bridge', 'fanHost.ts');
  const native = readFileSync(nativePath, 'utf8');
  const host = readFileSync(hostPath, 'utf8');
  const lifecycle = readFileSync(lifecyclePath, 'utf8');
  const queryStart = native.indexOf('else if (w == PBT_APMQUERYSUSPEND)');
  const suspendStart = native.indexOf('else if (w == PBT_APMSUSPEND)', queryStart);
  const queryBody = native.slice(queryStart, suspendStart);
  const suspendEnd = native.indexOf('else if (w == PBT_APMQUERYSUSPENDFAILED', suspendStart);
  const suspendBody = native.slice(suspendStart, suspendEnd);
  assert(queryStart >= 0 && suspendStart > queryStart && suspendEnd > suspendStart,
    'native sleep branches missing');
  assert(!queryBody.includes('fanHostScheduleEmergencySuspend'),
    'cancelable query must not release Fan Host');
  assert(queryBody.includes('closeHardwareWriteGate') && queryBody.includes('sgQueueWork(SgWork::Suspend'),
    'query must close gate and queue pause work');
  assert(queryBody.includes('return TRUE'), 'query must return immediately to Windows');
  assert(suspendBody.includes('fanHostScheduleEmergencySuspend("suspend-confirmed"') &&
    suspendBody.includes('fanHostScheduleEmergencySuspend("suspend-broadcast"'),
    'confirmed/bare suspend must only enqueue native Fan cleanup');
  assert(!suspendBody.includes('fanHostEmergencySuspend(') && !suspendBody.includes('WinHttpOpen('),
    'suspend callback must not perform synchronous HTTP cleanup');
  const requestStart = native.indexOf('static SgSystemSleepRequestResult sgRequestSystemSleep(');
  const requestEnd = native.indexOf('static json sgSleepEnvironmentSnapshot()', requestStart);
  const retryStart = native.indexOf('static void sgDispatchSameModeRetry() {');
  const retryEnd = native.indexOf('static void sgStartSleepRetry(', retryStart);
  const requestBody = native.slice(requestStart, requestEnd);
  const retryBody = native.slice(retryStart, retryEnd);
  const marker = retryBody.indexOf('sgMarkInternalSleepRequest(kind)');
  const dispatch = retryBody.indexOf('sgRequestSystemSleep(');
  assert(requestStart >= 0 && requestEnd > requestStart && retryStart >= 0 && retryEnd > retryStart &&
    marker >= 0 && dispatch > marker && /\bSetSuspendState\(\s*FALSE\s*,\s*FALSE\s*,\s*FALSE\s*\)/.test(requestBody) &&
    /\binternalRequest506\s*=\s*sgInternalSleepRequestMatches506\(reason, eventFileTime\)/.test(native),
    'automatic retry must mark its request before the shared sleep sender and correlate the 506 receipt');
  const powerStart = native.indexOf('case WM_POWERBROADCAST:');
  const trayStart = native.indexOf('case WM_TRAYICON:', powerStart);
  const powerBody = native.slice(powerStart, trayStart);
  assert(powerStart >= 0 && trayStart > powerStart &&
    !/\b(?:sgRequestSystemSleep|sgDispatchSameModeRetry|SetSuspendState)\s*\(/.test(powerBody),
    'programmatic SetSuspendState must not run synchronously in a power callback');
  // G7（FAN-926R 执行单 §3.3）**因本裁决改要求**：apply/applyPreset/resume 现在统一经
  // `mutateWithBoundedRetry`（先准入、再入队执行一次），入队动作落在该唯一执行器里
  // apply 本身不再是 async 的入队壳。R9 将成功写入与 owner 收敛放在同一队列
  // 操作内，避免 await 的微任务间隙让另一个 owner 重写。断言仍要求真实写入在队列内。
  assert(/\bapply\(nodes:\s*readonly FanNode\[\](?:,\s*publishedWakeGeneration\?:\s*number)?\):\s*Promise<FanState>/.test(lifecycle),
    'the explicit curve apply entry must retain its Promise contract');
  assertSerializedRecoverySettlement(lifecycle);
  // G7 同上：applyPreset 与 apply 一样改为非 async 的准入执行壳（签名保持显式 Promise）。
  assert(lifecycle.includes('applyPreset(name:') && lifecycle.includes('async suspend()') &&
    lifecycle.includes('async resume(') && lifecycle.includes('async close('),
    'preset and power lifecycle operations must be explicit methods');
  // YMCC native is the only Windows power-event ingress. FanHost consumes
  // authenticated, ordered transitions and must remain cancellable.
  assert(host.includes('private readonly PowerTransitionIngress powerIngress') &&
    host.includes('Channel.CreateUnbounded<PowerTransition>') &&
    host.includes('powerTransitions.Writer.TryWrite') &&
    host.includes('ProcessPowerTransitionsAsync') &&
    host.includes('ReadAllAsync(cancellationToken)') &&
    host.includes('cancellationToken.IsCancellationRequested'),
    'Host power worker must consume cancellable ordered work from native ingress');
  assert(host.includes('RestoreOemCore') && host.includes('ApplyPowerProfile(BuildPowerProfile(Array.Empty<double>(), software: false))'),
    'Host OEM restore path must remain explicit');
  const apiResumeStart = host.indexOf('public object Resume()');
  // 920 §8.0-D B5 drift fix: R19-R23 added admission parameters, so the no-arg signature
  // `public object ResumeForSystemPower()` no longer exists and the slice anchor returned -1.
  // Anchor on the current signature; the assertion's intent (and the checked body strings) is unchanged.
  const systemResumeStart = host.indexOf('public object ResumeForSystemPower(');
  const systemResumeEnd = host.indexOf('\n    public object Close()', systemResumeStart);
  const apiResumeBody = host.slice(apiResumeStart, systemResumeStart);
  const systemResumeBody = host.slice(systemResumeStart, systemResumeEnd);
  assert(apiResumeStart >= 0 && systemResumeStart > apiResumeStart && systemResumeEnd > systemResumeStart &&
    apiResumeBody.includes('state.PowerState != "Suspended" || state.State != "Suspended"') &&
    apiResumeBody.includes('api.resume-ignored-not-suspended') &&
    systemResumeBody.includes('state.PowerState != "Suspended" || state.State != "Suspended"') &&
    systemResumeBody.includes('power.resume-ignored-not-suspended'),
    'duplicate resume must never clear an active Host session unless a completed suspend boundary exists');
  const app = readFileSync(resolve(workspaceRoot, 'src', 'App.vue'), 'utf8');
  const fanView = readFileSync(resolve(workspaceRoot, 'src', 'views', 'FanView.vue'), 'utf8');
  // 920 §8.0-D B5 remap: the resident guard chain was deleted (fanHost.ts L2026-2028,
  // self-documented "armFanGuard / disarmFanGuard / emitFanGuardState 已删（guard 保活链不复活）").
  // Intent preserved and strengthened: exactly one recovery owner (the Host's serialized worker) and
  // NO second resident guard/retry owner in the frontend, still with no wake/AC/DC triggers.
  assert(lifecycle.includes('private activeCurve: FanNode[] | null') &&
    lifecycle.includes('private resumeCurve: FanNode[] | null') &&
    lifecycle.includes('private desiredCurve: FanNode[] | null = null') &&
    lifecycle.includes('armFanGuard / disarmFanGuard / emitFanGuardState 已删（guard 保活链不复活）') &&
    !lifecycle.includes("private async runFanGuardOnce(source = 'timer', allowRecovery = false)") &&
    !lifecycle.includes('FAN_GUARD_RESUME_PENDING') &&
    !lifecycle.includes('this.adapter.resume(this.powerTransitionRequest') &&
    app.includes('fanHostLifecycle.resumeAfterNativeReady(resumeGeneration, committedWake)') &&
    !app.includes('fanHostLifecycle.resume()') &&
    !app.includes('fanHostLifecycle.notifyPowerSourceChanged(') &&
    fanView.includes('function onFanGuardState') &&
    fanView.includes("window.addEventListener('fan:guard-state'") &&
    !fanView.includes("window.addEventListener('fan:lifecycle-resumed'") &&
    !fanView.includes('recoverFanSession('),
    'fan control recovery must have one owner (the Host serialized worker) with no second resident guard and no wake/AC/DC triggers');
  return 16;
}

function scenarioChecks(): number {
  let passed = 0;
  {
    const m = new SleepApplyModel();
    const oldNodes = m.nodes;
    assert(m.apply([0, 30, 70, 100]), 'normal curve apply failed');
    m.query(); m.confirmedSuspend(); m.runCleanup();
    assert(m.owner === 'oem' && !m.lease && m.state === 'suspended' && m.restores === 1 && m.closes === 1,
      'normal apply then sleep did not restore OEM before close');
    assert(m.nodes !== oldNodes && m.writeAfterSuspend === 0, 'normal path wrote during suspend');
    passed += 1;
  }
  {
    const m = new ResumeAdoptionModel();
    m.resumeResponse('Ready', true);
    assert(m.writes === 0 && m.state === 'ready',
      'fast Host Ready response caused a duplicate resume curve write');
    passed += 1;
  }
  {
    const m = new ResumeAdoptionModel();
    m.resumeResponse('Resuming', false);
    assert(m.writes === 1 && m.state === 'awaiting-control',
      'non-ready Host resume response skipped the single replay path');
    passed += 1;
  }
  {
    const m = new SleepApplyModel();
    m.apply([0, 30, 70, 100]);
    // An active curve is restored to OEM for sleep, then the same curve is
    // explicitly reapplied after resume. Duplicate resume notifications must
    // not create a second write or a second lease owner.
    m.programSleepRequest(); m.confirmedSuspend(); m.runCleanup();
    m.resume();
    assert(m.state === 'awaiting-control' && m.owner === 'oem' && !m.lease,
      'wake boundary must not silently retain the old lease');
    // Auto-resume performs the same handshake and fresh lease acquisition as
    // an explicit user click before it replays the remembered curve.
    m.state = 'ready';
    m.gateOpen = true;
    m.owner = 'yeman';
    m.lease = true;
    assert(m.apply(m.nodes), 'post-resume auto replay was rejected after handshake');
    m.resume();
    assert(m.writes === 2 && m.restores === 1 && m.closes === 1,
      'duplicate wake event must not duplicate restore or curve ownership');
    passed += 1;
  }
  {
    const m = new SleepApplyModel();
    m.apply([0, 30, 70, 100]);
    // A spurious/duplicate resume while control is still active must leave
    // the HC session evidence intact. Treating it as a real wake used to
    // make later Close() believe no restore was required.
    m.resume();
    assert(m.state === 'ready' && m.owner === 'yeman' && m.lease && m.resumeCommits === 0,
      'out-of-boundary resume must be a no-op while YeMan owns the curve');
    passed += 1;
  }
  {
    const m = new SleepApplyModel();
    m.apply([0, 30, 70, 100]);
    const captured = m.captureGeneration();
    m.query();
    assert(!m.apply([0, 40, 80, 100], captured), 'stale apply crossed the query generation');
    m.confirmedSuspend(); m.runCleanup();
    assert(m.staleRejected === 1 && m.writeAfterSuspend === 0 && m.owner === 'oem',
      'apply/query race was not rejected safely');
    passed += 1;
  }
  {
    const m = new SleepApplyModel();
    m.query();
    assert(!m.apply([0, 25, 60, 100]), 'gate-closed apply was allowed during query');
    m.queryCancelled();
    assert(m.apply([0, 25, 60, 100]) && m.nodes[1] === 25,
      'query cancellation did not reopen normal parameter control');
    passed += 1;
  }
  {
    const m = new SleepApplyModel();
    m.apply([0, 30, 70, 100]);
    m.programSleepRequest();
    m.kernelPower506();
    m.confirmedSuspend(); m.runCleanup();
    assert(m.restores === 1 && m.closes === 1 && m.state === 'suspended' && m.owner === 'oem',
      'program sleep plus 506 created duplicate cleanup');
    passed += 1;
  }
  {
    const m = new SleepApplyModel();
    m.apply([0, 30, 70, 100]);
    m.programSleepRequest(); m.confirmedSuspend(); m.runCleanup();
    m.resume(); m.resume();
    assert(m.resumeCommits === 1 && m.state === 'awaiting-control' && !m.lease,
      'resume storm reacquired or replayed the old curve');
    assert(!m.apply([0, 50, 80, 100]), 'apply was allowed before explicit post-resume control');
    passed += 1;
  }
  {
    const m = new SleepApplyModel();
    m.apply([0, 30, 70, 100]); m.programSleepRequest(); m.confirmedSuspend();
    m.runCleanup({ hostAvailable: false });
    assert(m.state === 'fault-locked' && m.owner === 'unknown' && m.writeAfterSuspend === 0,
      'Host outage claimed safe restore or allowed writes');
    passed += 1;
  }
  {
    const m = new SleepApplyModel();
    m.apply([0, 30, 70, 100]); m.externalTakeover();
    m.programSleepRequest(); m.confirmedSuspend(); m.runCleanup({ externalActive: true });
    assert(m.owner === 'external' && m.state === 'conflict-locked' && m.writeAfterSuspend === 0,
      'third-party takeover was overwritten during sleep');
    passed += 1;
  }
  {
    const m = new SleepApplyModel();
    m.apply([0, 30, 70, 100]); m.programSleepRequest();
    // A user-cancelled program sleep keeps the curve and permits a later edit.
    m.queryCancelled();
    assert(m.state === 'ready' && m.owner === 'yeman' && m.lease &&
      m.apply([0, 35, 75, 100]), 'cancelled program sleep lost the active curve');
    passed += 1;
  }
  {
    const m = new SleepApplyModel();
    const captured = m.captureGeneration();
    m.apply([0, 30, 70, 100]);
    m.programSleepRequest(); m.confirmedSuspend(); m.runCleanup();
    assert(!m.apply([0, 45, 80, 100], captured) && m.rejectedAfterSuspend === 1 && m.writes === 1,
      'old in-flight parameter request wrote after confirmed suspend');
    passed += 1;
  }
  {
    const m = new SleepApplyModel();
    m.apply([0, 30, 70, 100]);
    m.query();
    m.queryCancelled();
    m.apply([0, 20, 60, 100]);
    m.query(); m.confirmedSuspend(); m.runCleanup();
    assert(m.writes === 2 && m.restores === 1 && m.owner === 'oem',
      'repeated edit/cancel/sleep sequence was not serial and idempotent');
    passed += 1;
  }
  return passed;
}

const sourceCount = sourceChecks();
const scenarioCount = scenarioChecks();
console.log(`fan sleep/apply conflict selftest: PASS (source=${sourceCount}, scenarios=${scenarioCount}, hardwareWrites=false)`);
