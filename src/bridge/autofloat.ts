import { getPolicyGame } from './gamePolicyTarget';
import { GUARD_CPU_TIMEOUT_MS, guardFloorRule, midFloorRoom, SAVING_RULES, automaticCpuControls, guardedCpuResponse, constrainPendingApuGuard, finishFloatProtection, floatProtectionMHz, type FloatCpuProtection, stepContinuousFloat, beginInvalidTdpRecovery, finishInvalidTdpRecovery, type InvalidTdpRecovery, type ContinuousSideControls, type ContinuousFloatState, type ControlSide } from './performanceControls';
import { displayedFramerateForControl, type DisplayedFramerate } from './monitorControlFramerate';
import { monitorProofFresh, monitorCpuFresh } from './monitorSnapshotSignals';
import { observePerformanceReceipt } from './tdpStaticDiagnostics';
// autofloat.ts — 自动浮动优化桥层（CPU主频调度 + TDP节能联动）
//
// 架构（196 后）：数据经统一入口 src/bridge/monitorData.ts（新 native 走内存快照 monitor.snapshot；
// 旧 native 自动回退原四文件通路）。数据语义与历史一致：
//   · 有真实游戏时：native 每秒产出 { ts, fps, fps1, gpu, packagePower, game, pid }（fps-status 语义）；
//     后台优先使用游戏 Displayed。LS 占用帧率组时可使用同一游戏独立帧时间，HUD 数据不进入控制。
//   · 未检测到游戏时：按既有降频 cadence 扫描，只出心跳（fps-monitor.hb 语义），不产出状态数据。
// 前端每秒取数（readStatus，经统一入口）：先看真实游戏数据（<5s 且含 game），再看心跳
// （<15s 区分"守护存活但空闲"与"守护已死"），由常驻单例执行连续控制循环，
// 通过逐条 applyFloatPowerParams 写入 —— 原有全部联动（最小CPU三联动、
// EPP、节流状态等）自动一起生效。
//
// 调度主要看帧率（目标 vs 实际 avg），并叠加 HWiNFO 信号：
//   · 1% Low：独立参与试探收益与回退；缺失时不制造帧率样本
//   · CPU 使用率：CPU 压力大时暂停 CPU 降频，达到恢复条件时回升
//   · CPU Package Power：复用监控快照识别持续超限；合法目标仍由当前设定及节能档位决定
// 全部信号消费 YMCC 统一快照：后台 Displayed 与 HUD Presented 独立，CPU 压力来自统一 Windows 采样。
// 真实游戏识别由 native 游戏识别阀门完成；HWiNFO 帧率只决定浮动输出是否可用。
//
// 守护生命周期（196）：start/stop 在统一入口同时登记 CPU 压力与 FPS 需求（{top:true,fps:true}），
// 与展示端需求互不干扰；fps-status.json/fps-monitor.hb 契约仅在兼容（文件）通路存在。

import { invoke } from './ipc';
import { getSharedPowerLifecycle, sharedPowerOperationKey, sharedPowerWriteScope, type SharedPowerWriteScope } from './powerLifecycleState';
import { acquireMonitorDemand, subscribeMonitorControlSnapshot, monitorDemandConfirmed, monitorSnapshotEpoch, readMonitorSnapshot, setMonitorDataPowerControlDir, type MonitorSnapshotView } from './monitorData';
import { getSettingsGeneration, assertSettingsGeneration, readSettingsSection, saveSettingsSection } from './settingsRepository';
import {
  applyFloatPowerParams,
  readPowerParams,
  type PowerParams,
  detectPowerModeReliable,
  readTdp,
  setTdp,
  detectVendor,
  readRtssLimit,
  setRtssLimit,
  getTdpHardwareMinimum,
  getTdpHardwareMaximum,
  getTdpExecutionCapability,
  resolveTdpTarget,
  type Vendor,
  ensureTdpDaemon,
  getActiveScheme,
  setActiveSchemeForPowerScope,
  PW,
} from './yeman';

let PC_DIR = 'C:\\SOFT\\YeMan\\PowerControl';
// 196：fps-status.json / fps-monitor.hb / hwinfo-ok 的读取已并入统一数据入口
// （monitorData.ts，路径由 setMonitorDataPowerControlDir 同步），本文件不再直接读。

export function setAutofloatPowerControlDir(dir: string): void {
  PC_DIR = dir.replace(/\//g, '\\').replace(/\\+$/, '');
  // 统一入口（含旧 native 的四文件回退通路）必须使用同一目录。
  setMonitorDataPowerControlDir(PC_DIR);
}

function safeProfile(p: string): FloatProfile {
  return p === 'none' || p === 'eco' || p === 'bal' || p === 'perf' || p === 'aggressive' ? p : 'bal';
}
function safeTarget(t: number): FpsTarget {
  if (!Number.isFinite(Number(t)) || Number(t) === 0) return 0;
  const v = Math.round(Number(t) / 5) * 5;
  return v >= FPS_TARGET_MIN && v <= FPS_TARGET_MAX ? v : 0;
}

export type TdpFloatStrategy = 'none' | 'small' | 'medium' | 'large' | 'aggressive';
// Compatibility presentation uses the same ratios as the sole controller.
export const TDP_FLOAT_STRATEGIES = Object.fromEntries(
  Object.entries(SAVING_RULES).map(([key, rule]) => [key, { name: rule.label, ratio: rule.ratio }]),
) as Record<TdpFloatStrategy, { name: string; ratio: number }>;

// 编辑性能组合的显示契约：瓦数是主体，执行策略只能作为小字。
// 顺序和文案属于用户确认过的稳定接口，禁止在视图里各自重写。
export const TDP_FLOAT_STRATEGY_ORDER: TdpFloatStrategy[] = [
  'none', 'small', 'medium', 'large', 'aggressive',
];
export const TDP_FLOAT_EXECUTION_LABELS: Record<TdpFloatStrategy, string> = {
  none: '无下降执行',
  small: '小幅浮动执行',
  medium: '中幅浮动执行',
  large: '大幅浮动执行',
  aggressive: '激进浮动执行',
};

function safeTdpStrategy(v: string): TdpFloatStrategy {
  return v === 'none' || v === 'small' || v === 'medium' || v === 'large' || v === 'aggressive' ? v : 'small';
}

// 读取持久化配置（失败回退默认 关闭/平衡/小幅度）
async function readConfig(): Promise<{ target: FpsTarget; profile: FloatProfile; tdpStrategy: TdpFloatStrategy }> {
    const tdp = await readSettingsSection<any>('tdp');
    const j = (tdp.float || {}) as { target?: number; profile?: string; tdpStrategy?: string };
    return {
      target: safeTarget(Number(j.target)),
      profile: safeProfile(String(j.profile)),
      tdpStrategy: safeTdpStrategy(String(j.tdpStrategy)),
    };
}

// 写入当前 帧数目标 + 调度档位 + TDP 策略：同一路径串行原子保存，后提交值不会被旧请求反向覆盖。
let configWriteQueue: Promise<void> = Promise.resolve();
let configWriteRevision = 0;
function writeConfig(): Promise<void> {
  const generation = getSettingsGeneration();
  const revision = ++configWriteRevision;
  const snapshot = { float: { target: curTarget, profile: curProfile, tdpStrategy: curTdpStrategy } };
  const ownsSelection = () => revision === configWriteRevision && getSettingsGeneration() === generation &&
    curTarget === snapshot.float.target && curProfile === snapshot.float.profile && curTdpStrategy === snapshot.float.tdpStrategy;
  const next = configWriteQueue.then(async () => {
    try { await saveSettingsSection('tdp', snapshot, generation); }
    catch (error) {
      // Restore selection from durable settings only if no newer submission
      // owns it. No rollback is allowed to clobber a later user's selection.
      if (ownsSelection()) {
        try {
          const durable = await readConfig();
          if (ownsSelection()) {
            curTarget = durable.target;
            curProfile = durable.profile;
            curTdpStrategy = durable.tdpStrategy;
            notify();
          }
        } catch { /* A read failure must not manufacture persisted defaults. */ }
      }
      throw error;
    }
  });
  configWriteQueue = next.catch(() => {});
  return next;
}

// ── 档位：CPU 性能压制档（左→右压制递增，与 TDP 向下策略同方向：小/中/大/激进）──
// 频率范围整体反转：小幅度=压制最轻（主频上限最高），激进幅度=压制最狠（主频上限最低）
export type FloatProfile = 'none' | 'eco' | 'bal' | 'perf' | 'aggressive';
// Legacy profile names are accepted only while reading old settings.
// Runtime decisions use ContinuousSideControls + stepContinuousFloat.

// ── 帧数目标：连续值，30–300、5 帧步进（0 = 不锁帧/关闭浮动）──
export const FPS_TARGET_MIN = 15;
// 性能调度帧数目标/RTSS 锁帧/浮动目标统一上限 300FPS（2026-08-04 起由 200 放开；0 表示不锁帧）。
export const FPS_TARGET_MAX = 300;
export const FPS_TARGET_STEP = 5;
export type FpsTarget = number;
export function clampFpsTarget(t: number): number {
  if (Number(t) === 0) return 0; // 0 = 不锁帧
  const v = Math.round(Number(t) / FPS_TARGET_STEP) * FPS_TARGET_STEP;
  return Math.max(FPS_TARGET_MIN, Math.min(FPS_TARGET_MAX, v));
}

function floatTdpMinimum(): number { return getTdpHardwareMinimum(); }
function boundFloatTdp(watts: number): number {
  return Math.max(floatTdpMinimum(), Math.min(getTdpHardwareMaximum(), Math.round(watts)));
}
export function getTdpTarget(tdpMax: number, strategy: TdpFloatStrategy): number {
  if (!Number.isFinite(tdpMax) || tdpMax <= 0) return 0;
  // Bound the baseline BEFORE computing ratios: 55/120W intent must not
  // create a 41W floor or recovery target on a 35W admitted device.
  // Display/CPU consumers stay pure even when a descriptor is not ready.
  const maximum = Math.max(getTdpHardwareMinimum(), Math.min(getTdpHardwareMaximum(), Math.round(tdpMax)));
  if (strategy === 'none') return maximum;
  const p = TDP_FLOAT_STRATEGIES[strategy];
  return Math.max(getTdpHardwareMinimum(), Math.floor(maximum * (1 - p.ratio)));
}

async function applyTdpLimit(next: number, reassert = false, recoveryCurrent?: () => boolean, power = captureFloatWritePower(), onSubmit?: () => void): Promise<number> {
  if (!power?.current()) return 0;
  const runId = floatRunId, targetRevision = tdpTargetRevision, owner = continuousOwner;
  const game = getPolicyGame(), gamePid = game?.pid ?? 0, gameBirth = String(game?.processCreated || '');
  // This owner's validated full budget is the fallback, never a missing value,
  // a trial receipt or the UI slider's wider selectable range.
  if (!owner || !Number.isFinite(owner.safeTdp) || owner.safeTdp < floatTdpMinimum() || owner.safeTdp > getTdpHardwareMaximum()) return 0;
  const floor = getTdpTarget(owner.safeTdp, owner.bank.auto.saving);
  if (!Number.isFinite(next) || next < floor || next > owner.safeTdp || owner.bank.tdp !== owner.safeTdp) {
    owner.tdpSafetyReason = '浮动目标无效或越过允许区间，保留设定TDP并暂停浮动';
    owner.bank.tdp = owner.safeTdp;
    owner.state = { ...owner.state, watts: tdpLimit > 0 ? tdpLimit : owner.safeTdp, trial: null, stable: 0 };
    notify(); return 0; // Bad data skips this round; never turn it into a command.
  }
  if (continuousOwner && (continuousOwner.revoked || !await continuousOwner.current())) return tdpLimit;
  const capability = await getTdpExecutionCapability(); // CPU bounds are brand-independent.
  if (runId !== floatRunId || targetRevision !== tdpTargetRevision) return tdpLimit;
  const value = resolveTdpTarget(Math.round(next), capability).effectiveW;
  // Resolve/device bounds must not expand an otherwise valid game budget.
  if (!Number.isFinite(value) || value < floor || value > owner.safeTdp) {
    owner.tdpSafetyReason = '设备解析目标越过设定TDP区间，已暂停浮动';
    notify(); return 0;
  }
  const isCurrent = () => power.current() && runId === floatRunId && targetRevision === tdpTargetRevision && continuousOwner === owner && !owner.revoked && (!owner.tdpEditPaused || recoveryCurrent?.() === true) &&
    (owner.current.isCurrent?.() ?? true) && (getPolicyGame()?.pid ?? 0) === gamePid && String(getPolicyGame()?.processCreated || '') === gameBirth &&
    Number.isFinite(owner.safeTdp) && owner.bank.tdp === owner.safeTdp && value <= Math.min(owner.safeTdp, owner.pendingTdpMax ?? owner.safeTdp) && value >= getTdpTarget(owner.safeTdp, owner.bank.auto.saving);
  if (value <= 0 || (!reassert && value === tdpLimit)) return tdpLimit;
  const vendor = (capability.cpuFamily === 'intel-arc-g3' || capability.cpuFamily === 'intel-arc-g3-extreme') ? 'intel' :
    tdpVendor !== 'unknown' ? tdpVendor : await detectVendor().catch(() => 'unknown' as Vendor);
  if (vendor === 'unknown') return tdpLimit;
  // 与顶部 TDP 滑块共用 setTdp 的实际下发路径；save:false 保证只改硬件临时值，不改 TDP最大值配置。
  // Share the already authenticated resident pipe; no marker/ping/process probe.
  // The native write lease remains authoritative at actual dispatch.
  if (continuousOwner && (continuousOwner.revoked || !await continuousOwner.current())) return tdpLimit;
  if (!isCurrent()) return 0;
  onSubmit?.();
  let accepted: number | null = null;
  const applied = await setTdp(tdpMode, value, { apply: true, save: false, vendor, source: 'autofloat', minWatts: floor, maxWatts: owner.safeTdp,
    currentMaxWatts: owner.current.tdpMaximum, isCurrent, power, onAccepted: w => { accepted = w; } });
  if (runId !== floatRunId || targetRevision !== tdpTargetRevision) return tdpLimit;
  if (!isCurrent()) return 0; // Keep old/cancelled receipts out of this owner's state.
  if (!applied) { tdpLimit = 0; notify(); return 0; }
  if (accepted === null || !Number.isFinite(accepted) || accepted < getTdpHardwareMinimum() || accepted > value) {
    owner.tdpSafetyReason = 'TDP回执缺失或无效，已暂停浮动并保留设定目标';
    tdpLimit = 0; notify(); return 0;
  }
  if (accepted < floor) owner.tdpSafetyReason = 'TDP接受值低于浮动下限，已暂停浮动并恢复设定目标';
  tdpVendor = vendor;
  tdpLimit = accepted;
  if (owner) owner.tdpHealth = { writtenAt: Date.now(), observedAt: 0, highSince: 0, retryAt: owner.tdpHealth?.retryAt ?? 0 };
  if (tdpMax <= 0 && !owner.tdpSafetyReason) {
    // Only the first confirmed full-budget write establishes this owner's
    // baseline. A temporary trial/rollback receipt must never ratchet it down.
    tdpMax = accepted;
    tdpOriginal = accepted;
    owner.bank.tdp = owner.safeTdp = accepted;
  }
  if (owner.tdpSafetyReason) owner.state = { ...owner.state, watts: accepted, trial: null, stable: 0 };
  if (accepted >= floor) {
    try { owner.onTdpAccepted?.({ requested: value, accepted }); } catch { /* an observer cannot revoke the accepted write */ }
  }
  notify();
  return accepted;
}

export interface FloatStatus {
  ts: number;
  source?: DisplayedFramerate['source'];
  losslessActive?: boolean;
  fps: number; // 游戏自身帧率
  fps1: number; // 同源 1% low，缺失为 -1
  gpu: number | null; // HWiNFO GPU 3D 负载最大值%（多 GPU 取最大，比 Win32_Perf 准）
  packagePower: number; // HWiNFO CPU Package Power，单位 W；0=未读取到
  game: string | null;
  pid: number;
  observedAt?: number;
  fps1ObservedAt?: number;
  processCreated?: string;
  idle?: boolean; // 仅守护心跳，无真实游戏帧率数据
}

// 登记统一采集需求；唯一 native 采集线程负责取数及上游恢复。
let monitorStartInFlight: Promise<void> | null = null;
// 控制同时需要 CPU 压力与 FPS；统一入口合并需求，与顶部/内页的展示生命周期互不干扰。
let fpsDemandRelease: (() => void) | null = null;
export async function startMonitor(): Promise<void> {
  if (monitorStartInFlight) return monitorStartInFlight;
  monitorStartInFlight = (async () => {
    // Continuous control consumes Windows CPU pressure as well as FPS. Own both
    // channels instead of relying on the visibility of the topbar/HUD.
    const fps = continuousOwner?.bank.auto.floatProtection !== true || !!continuousOwner.targetPid;
    if (!fpsDemandRelease) fpsDemandRelease = acquireMonitorDemand('autofloat', { top: true, fps, fileSystem: false });
    // 196/197：只有 native 回执确认才算已启动；仅登记需求不得置为已拉起
    //（未确认时 tick 的失联分支按既有冷却/突发上限继续重试，不造成重启风暴）。
    monitorLaunched = fps ? monitorDemandConfirmed().fps : monitorDemandConfirmed().top;
  })();
  try {
    await monitorStartInFlight;
  } finally {
    monitorStartInFlight = null;
  }
}

// 释放本控制器的 CPU/FPS 需求；其他消费者仍可保留对应通道。
export async function stopMonitor(): Promise<void> {
  if (fpsDemandRelease) {
    fpsDemandRelease();
    fpsDemandRelease = null;
  }
  monitorLaunched = false; // 显式停止 → 允许后续按需重拉
}

// Read the independent game receipt from the single YMCC top snapshot.
// Missing/expired game data means control waits; compositor/HUD values do
// not substitute. The original heartbeat still distinguishes idle from dead.
export async function readStatus(): Promise<FloatStatus | null> {
  return statusFromSnapshot(await readMonitorSnapshot());
}

function statusFromSnapshot(view: MonitorSnapshotView | null): FloatStatus | null {
  if (!view) return null;
  const now = Date.now(), displayed = displayedFramerateForControl(view, now), top = view.top;
  // Presentation fallback never substitutes a control sample, even if it has
  // the same generic fps label. The original game producer proof owns age.
  if (displayed && top) {
    return { ts: displayed.observedAt, observedAt: displayed.observedAt, source: displayed.source,
      losslessActive: displayed.losslessActive===true || displayed.source==='rtss-game-frames',
      fps1ObservedAt: displayed.fps1 === null ? undefined : displayed.observedAt,
      processCreated: displayed.processCreated, fps: displayed.fps, fps1: displayed.fps1 ?? -1,
      gpu: top.gpuSelectionPresent === true && typeof top.gpuUsagePct === 'number' && Number.isFinite(top.gpuUsagePct) && top.gpuUsagePct >= 0 && top.gpuUsagePct <= 100 ? top.gpuUsagePct : null,
      packagePower: top.cpuPowerValid !== false && typeof top.tdpW === 'number' && Number.isFinite(top.tdpW) && top.tdpW >= 0 ? top.tdpW : -1,
      game: displayed.game, pid: displayed.pid };
  }
  if (monitorProofFresh(view.heartbeatAt, now, 15000)) {
    return {
      ts: view.heartbeatAt,
      fps: 0,
      fps1: 0,
      gpu: 0,
      packagePower: 0,
      game: null,
      pid: 0,
      idle: true,
    };
  }
  return null;
}

// ── HWiNFO 状态观察 ──
// 恢复动作只由 native 数据读取链路在故障边沿触发一次；前端只观察健康标记，
// 禁止额外枚举进程、启动脚本或高频轮询恢复，避免重新干扰 UI 渲染。
function snapshotHwinfoHealthy(view: MonitorSnapshotView | null): boolean {
  return view !== null && !view.hwDown && monitorProofFresh(view.hwinfoOkAt, Date.now(), 6000);
}
async function hwinfoStatus(): Promise<boolean> {
  return snapshotHwinfoHealthy(await readMonitorSnapshot());
}

const HWINFO_RECOVERY_GRACE_MS = 30000;

interface TickMonitorObservation {
  view: MonitorSnapshotView | null;
  startedAt: number; wallStartedAt: number;
}
async function ensureHwiNfo(isCurrent: () => boolean, observed?: TickMonitorObservation): Promise<boolean> {
  // Keep health notifications asynchronous to the control tick, as before.
  // Validate context after yielding and consume the observation synchronously.
  if (observed) await Promise.resolve();
  if (!isCurrent()) return false;
  const age = observed ? performance.now() - observed.startedAt : -1;
  const reusable = observed && age >= 0 && age < 1000 && Date.now() >= observed.wallStartedAt;
  const healthy = reusable ? snapshotHwinfoHealthy(observed.view) : await hwinfoStatus();
  if (!isCurrent()) return false;
  if (observed) hwinfoPollTs = Date.now();
  if (healthy) {
    hwinfoDown = false;
    hwinfoErr = false;
    hwinfoNoExe = false;
    hwinfoRecoveryAttempted = false;
    return true;
  }

  hwinfoDown = true;
  hwinfoNoExe = false;
  if (!hwinfoRecoveryAttempted) {
    hwinfoRecoveryAttempted = true;
    hwinfoRecoveryTs = Date.now();
    hwinfoErr = false;
  } else if (Date.now() - hwinfoRecoveryTs >= HWINFO_RECOVERY_GRACE_MS) {
    hwinfoErr = true;
  }
  notify();
  return false;
}

/* ── ContinuousPerformance runtime status types ───────────────────── */
export interface CtlState {
  freq: number;
  aggr: number;
}
export type CtlAction = 'down-freq' | 'down-tdp' | 'up-freq' | 'up-tdp' | 'hold';

/* ── 单例控制器（模块级，路由切页不中断）───────────────────────
 * 连续性能面板负责 UI；1 秒控制循环挂在模块单例上，
 * 切到其它页面仍持续调节。写入始终走逐条 applyFloatPowerParams —— 原有联动
 * （最小CPU三联动跟积极性等）全部一起生效。
 */
export interface FloatInfo {
  enabled: boolean;
  tdpOwnerCurrent: boolean; // cached lease only; enabled timer is not TDP ownership
  protection?: { side: ControlSide; pid: number; birth: string; baseMHz: number; limitMHz: number; aggressiveness: number; returning: boolean };
  tdpControlObservedAt?: number; // last completed control observation, not timer registration
  target: FpsTarget;
  profile: FloatProfile;
  tdpStrategy: TdpFloatStrategy;
  tdpMax: number;
  tdpRequestedMax?: number; // portable saved intent; tdpMax is the admitted baseline
  tdpTarget: number;
  tdpApplied: number;
  tdpSafetyReason?: string; // probe pause; valid samples can resume the existing owner
  status: FloatStatus | null; // 守护最新状态（null=无数据/守护未就绪）
  state: CtlState; // 当前控制量（主频上限 + 积极性）
  lastAction: CtlAction | 'idle' | 'wait';
  tdpState: CtlAction | 'idle' | 'wait'; // TDP 这一排专用的状态标注（降TDP/回调TDP/稳定）
  hwinfoDown: boolean; // HWiNFO 共享内存不可用（未开启/传感器缺失/内存共享未启用）
  hwinfoErr: boolean;  // 一次完整自动修复尝试（10 秒轮询）结束仍不可用 → UI 才弹提示
  hwinfoNoExe: boolean; // 补救时 HWiNFO 进程不在（未装/未启动）→ 两套逻辑之「无 HW」
}

let timer: ReturnType<typeof setInterval> | null = null;
let stopControlSnapshots: (() => void) | null = null;
interface FloatControlObservation { key: string; at: number }
let lastControlPush: FloatControlObservation | null = null;
let lastControlObservation: FloatControlObservation | null = null;

function currentControlObservationTime(observation: FloatControlObservation | null): number {
  if (!observation) return 0;
  const power = getSharedPowerLifecycle();
  return !power?.scopeReadbackPending && sharedPowerOperationKey(power) === observation.key ? observation.at : 0;
}
let ctl: CtlState = { freq: 0, aggr: 100 };
let snapshot: PowerParams | null = null; // 开启前的面板参数，供锁定/显示使用
let curTarget: FpsTarget = 0;
let curProfile: FloatProfile = 'bal';
let curTdpStrategy: TdpFloatStrategy = 'small';
let tdpMax = 0; // admitted effective baseline; never an out-of-range saved intent
let tdpRequestedMax = 0;
let tdpTargetRevision = 0;
let tdpLimit = 0; // 当前实际下发到 YeManTdpCtl 的临时目标上限，单位 W
let tdpOriginal = 0; // admitted recovery/idle baseline; disableFloat never restores TDP
let tdpMode: 'ac' | 'dc' = 'ac';
let tdpVendor: Vendor = 'unknown';
let lastAction: FloatInfo['lastAction'] = 'idle';
let lastTdpAction: FloatInfo['lastAction'] = 'idle';
let lastStatus: FloatStatus | null = null;
let monitorLaunched = false; // 守护已被前端拉起（未显式停止）→ 失联时先不重拉，避免瞬读抖动把健康守护误杀重启
const RESTART_BURST_MAX = 6; // 连续 6 次重拉仍无状态 → 冷却拉长到 30s，避免守护持续故障时 5s 一次的进程风暴
let starting = false;    // 启用流程进行中标志（防并发双启动守护 + 双控制循环）
let stopping = false;    // disableFloat 在 enableFloat 启动期间被调用 → 等启动完成后自动关闭
let stoppingUnlockRtss: FloatRtssWrite | null = null;
let tickRunning = false; // 控制循环重入锁：tick 内含多个 await（读状态/电源模式/下发硬件），
                         // 防止 setInterval 重叠触发多个 tick 交错争抢 UI 线程消息泵与进程池
                         // （鼠标旁转圈 IDC_APPSTARTING 的根因之一）。
let ctlApplyQueue: Promise<void> = Promise.resolve(); // tick 与外部热切档共用 CPU 参数写入队列
let hwinfoDown = false;                  // HWiNFO 共享内存不可用
let hwinfoErr = false;                   // 完整修复尝试（10 秒轮询）结束仍不可用
let hwinfoRecoveryAttempted = false;     // 已观察本次 YMCC 原生恢复（避免重复提示）
let hwinfoRecoveryTs = 0;                // 上次观察到恢复等待状态的时间戳（30s 前端宽限）
let hwinfoNoExe = false;                 // 补救时 HWiNFO 进程不在（未装/未启动）→ 两套逻辑之「无 HW」
let hwinfoPollTs = 0;                    // 上次 HWiNFO 健康轮询时间戳（2s 间隔）
let tdpModeCheckTs = 0;                  // 上次 AC/DC 电源模式探测时间戳（1s 间隔，插拔电源后快速跟随）
// Reconcile AC/DC promptly; the native monitor already samples once per
// second while float control is active, so this does not add another clock.
const TDP_MODE_CHECK_MS = 1000;
const listeners = new Set<(info: FloatInfo) => void>();

function notify() {
  if (!listeners.size) return;
  const info = getFloatInfo();
  listeners.forEach((cb) => cb(info));
}

export function getFloatInfo(): FloatInfo {
  return {
    enabled: timer !== null || starting,
    tdpOwnerCurrent: !!continuousOwner && !continuousOwner.revoked && continuousOwner.current.isCurrent?.() !== false,
    protection: continuousOwner?.state.protection && !continuousOwner.protectionUnconfirmed &&
      continuousOwner.state.protection.target === curTarget && !continuousOwner.revoked ? {
      side: continuousOwner.side, pid: continuousOwner.targetPid, birth: continuousOwner.targetCreated || '',
      baseMHz: continuousOwner.state.protection.baseMHz, limitMHz: continuousOwner.state.frequencyMHz,
      aggressiveness: continuousOwner.state.aggressiveness,
      returning: continuousOwner.state.protection.returning === true,
    } : undefined,
    tdpControlObservedAt: currentControlObservationTime(lastControlObservation),
    target: curTarget,
    profile: curProfile,
    tdpStrategy: curTdpStrategy,
    tdpMax,
    tdpRequestedMax,
    tdpTarget: getTdpTarget(tdpMax, curTdpStrategy), // 策略目标（一次性下限，不随已下发值漂移）
    tdpSafetyReason: continuousOwner?.tdpSafetyReason,
    tdpApplied: tdpLimit, // 当前实际下发的临时值（逐步逼近中）
    status: lastStatus,
    state: { ...ctl },
    lastAction,
    tdpState: lastTdpAction,
    hwinfoDown,
    hwinfoErr,
    hwinfoNoExe,
  };
}

// 开启浮动优化前的「用户面板参数」快照（锁定功能要锁的就是这套，而不是浮动中的动态值）
export function getFloatSnapshot(): PowerParams | null {
  return snapshot ? { ...snapshot } : null;
}

// 解锁后恢复联动：立即把浮动优化当前控制量写回电源方案（未开启则空操作）
export async function reapplyFloat(): Promise<void> {
  // Never replay a temporary over-bias limit outside its authorized tick.
  if (timer !== null && !continuousOwner?.state.protection && !continuousOwner?.protectionUnconfirmed) await applyCtl().catch(() => {});
}

export function onFloatUpdate(cb: (info: FloatInfo) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

// 把当前控制量写入 AC/DC 电源方案，并延迟激活生效
// CPU 调度写入节流：控制循环每 1 秒决策，但硬件写入（applyCtl → 2~cmd + powercfg）
// 合并到每 CTL_FLUSH_MS 落地一次。避免每秒密集起子进程持续占满消息泵/线程池，
// 否则 OS 在 C++ UI 线程判定"持续忙" → 鼠标旁 IDC_APPSTARTING 转圈
// （手动调 CPU/TDP 只写一次不转，正是此差异）。仅 HWiNFO 提供真帧率时才进控制循环，
// 故「只有浮动 + HWiNFO 开才转圈」的根因在此。
let ctlApplyPending: FloatCpuRequest | null = null;
let ctlApplyRunning = false;
let floatRunId = 0;
let peripheralInit: Promise<void> | null = null;

interface FloatWritePower {
  key: string;
  scope: SharedPowerWriteScope;
  publication: number;
  current(): boolean;
}

function captureFloatWritePower(): FloatWritePower | null {
  const state = getSharedPowerLifecycle();
  const scope = sharedPowerWriteScope(state), key = sharedPowerOperationKey(state), publication = state?.publicationRevision;
  if (!scope || !key || publication === undefined || state?.scopeReadbackPending) return null;
  return { key, scope, publication, current() {
    const latest = getSharedPowerLifecycle();
    return !latest?.scopeReadbackPending && sharedPowerOperationKey(latest) === key && latest?.publicationRevision === publication;
  } };
}

// CPU batch updates change saved indices. Reload only while the same operation
// still owns the active scheme and its original power publication.
async function reactivateFloatPolicyAfterWrite(power: FloatWritePower, current: () => Promise<boolean>, cpuPolicyBatchId?: number,
    refreshCurrentOnly = false): Promise<'not-requested' | 'command-ack' | 'unconfirmed'> {
  // Protection uses the same verified native refresh as core policy: check
  // the active GUID at the write and again afterwards, without a separate
  // renderer-to-native read or a powercfg fallback on this critical path.
  if (!refreshCurrentOnly) {
    const active = await getActiveScheme().catch(() => '');
    if (active.toLowerCase() !== PW.YEMAN.toLowerCase()) return 'not-requested';
  }
  if (!await current()) return 'not-requested';
  try {
    await setActiveSchemeForPowerScope(PW.YEMAN, power.scope, power.publication, refreshCurrentOnly, cpuPolicyBatchId);
    return await current() ? 'command-ack' : 'unconfirmed';
  } catch { return 'unconfirmed'; }
}

interface FloatTdpHealth { observationKey?: string; writtenAt: number; observedAt: number; highSince: number; retryAt: number }
interface InterruptedFloatProbe {
  targetRevision: number;
  gamePid: number;
  gameBirth: string;
  prior: ContinuousFloatState;
  tdp: boolean;
  cpu: boolean;
}
interface ContinuousFloatOwner {
  // A lost/partial elevated batch may have changed the plan even without an
  // activation receipt. Only this still-current owner may settle that debt.
  protectionUnconfirmed?: boolean;
  protectionRetryAt?: number;
  guardWindow?: { at: number; hot: boolean; gpu?: string }[];
  interruptedProbe?: InterruptedFloatProbe;
  controlSampleKey?: string;
  controlSource?: FloatStatus['source'];
  invalidDataRecovery?: InvalidTdpRecovery;
  tdpHealth?: FloatTdpHealth;
  safeTdp: number; pendingTdpMax?: number; tdpSafetyReason?: string;
  bank: ContinuousSideControls; side: ControlSide; revoked?: boolean; tdpEditPaused?: boolean; retryAfter?: number; current: (() => Promise<boolean>) & { revoke?: () => void; isCurrent?: () => boolean; tdpMaximum?: () => number | null };
  applyCore: (watts: number, power: FloatWritePower) => Promise<void>; state: ContinuousFloatState; targetPid: number; targetCreated?: string; initialTdp?: { requested: number; accepted: number };
  onTdpAccepted?: (receipt: { requested: number; accepted: number }) => void;
}
let continuousOwner: ContinuousFloatOwner | null = null;

// Startup/wake corrections share the live float owner and hardware writer.
// Drain its old work and preserve its current target instead of restarting CPU
// control or raising a valid temporary target back to the full budget.
export async function reassertContinuousFloatTdp(): Promise<boolean | null> {
  const owner = continuousOwner, run = floatRunId;
  if (!owner) return null;
  const power = captureFloatWritePower();
  if (!power || owner.revoked || owner.tdpEditPaused || starting) return false;
  owner.tdpEditPaused = true;
  const current = () => power.current() && continuousOwner === owner && run === floatRunId && !owner.revoked && owner.tdpEditPaused === true;
  try {
    if (tickWork) await tickWork;
    await ctlApplyQueue;
    if (!current() || !await owner.current() || !current()) return false;
    // Let the active float loop settle a trial before reasserting its target.
    if (owner.interruptedProbe || (owner.state.trial && owner.controlSampleKey !== power.key)) return false;
    const target = tdpLimit >= getTdpTarget(owner.safeTdp, owner.bank.auto.saving) && tdpLimit <= owner.safeTdp ? tdpLimit : owner.safeTdp;
    return await applyTdpLimit(target, true, current, power) > 0 && current();
  } finally {
    if (continuousOwner === owner && run === floatRunId) owner.tdpEditPaused = false;
  }
}

// Source selection belongs to the shared power event lane, never the tick.
// Revoke before the queued new-side bank can await/drain old hardware work.
export function invalidateFloatPowerSource(side: ControlSide): void {
  const owner = continuousOwner;
  if (!owner || owner.revoked || owner.side === side) return;
  owner.revoked = true;
  owner.current.revoke?.();
  ++floatRunId;
  ctlApplyPending = null;
  if (owner.state.protection) notify();
}


// The existing schedule queue pauses the current owner before saving a TDP-only
// edit. Drain already-submitted work while its old durable context still matches;
// do not stop/reacquire monitoring, reload CPU policy or reset its control state.
export async function pauseContinuousFloatForTdpEdit(nextTdp?: number): Promise<{
  current(): boolean;
  accept(requested: number, accepted: number | null): void;
  release(): void;
} | null> {
  const owner = continuousOwner, run = floatRunId;
  if (!owner || owner.revoked || owner.tdpEditPaused || starting || timer === null || peripheralInit) return null;
  if (nextTdp !== undefined && (!Number.isFinite(nextTdp) || nextTdp < floatTdpMinimum() || nextTdp > getTdpHardwareMaximum())) return null;
  owner.pendingTdpMax = nextTdp;
  owner.tdpEditPaused = true;
  const current = () => continuousOwner === owner && !owner.revoked && run === floatRunId && timer !== null;
  const release = () => { owner.pendingTdpMax = undefined; owner.tdpEditPaused = false; };
  try {
    if (tickWork) await tickWork;
    await ctlApplyQueue;
    if (!current() || !await owner.current()) { release(); return null; }
    return {
      current,
      accept(requested, accepted) {
        if (!current()) return;
        owner.guardWindow = undefined; // Don't transfer pressure votes across a TDP edit.
        if (!Number.isFinite(requested) || requested < floatTdpMinimum() || requested > getTdpHardwareMaximum()) {
          owner.tdpSafetyReason = 'TDP编辑目标无效，已暂停浮动并保留原设定';
          owner.tdpHealth = { writtenAt: 0, observedAt: 0, highSince: 0, retryAt: 0 };
          notify(); return;
        }
        ++tdpTargetRevision;
        const maximum = boundFloatTdp(requested);
        const confirmed = accepted !== null && Number.isFinite(accepted) && accepted >= getTdpTarget(maximum, owner.bank.auto.saving) && accepted <= maximum;
        const baseline = confirmed ? accepted! : maximum;
        tdpRequestedMax = requested; tdpMax = confirmed ? baseline : 0; tdpOriginal = tdpMax;
        tdpLimit = confirmed ? baseline : 0;
        owner.tdpHealth = { writtenAt: Date.now(), observedAt: 0, highSince: 0, retryAt: 0 };
        owner.bank.tdp = owner.safeTdp = baseline;
        owner.tdpSafetyReason = confirmed ? undefined : 'TDP回执缺失或越界，保留设定TDP并等待有效数据';
        owner.state = { ...owner.state, watts: baseline, trial: null, stable: 0, lastDown: Date.now(), recoverUntil: Date.now() + 5000 };
        owner.retryAfter = confirmed ? undefined : Date.now() + 30000;
        lastTdpAction = confirmed ? 'hold' : 'wait';
        notify();
      },
      release,
    };
  } catch (error) { release(); throw error; }
}

export function holdContinuousFloatAfterCoreChange(): void {
  if (continuousOwner) continuousOwner.state = { ...continuousOwner.state, trial: null, stable: 0, recoverUntil: Date.now() + 10000 };
}
export function updateContinuousFloatCoreRules(bank: ContinuousSideControls): void {
  if (!continuousOwner) return;
  Object.assign(continuousOwner.bank.auto, { coreSplit: bank.auto.coreSplit, coreLow: bank.auto.coreLow, coreHigh: bank.auto.coreHigh });
}
async function restoreInterruptedFloatProbe(owner: ContinuousFloatOwner, power: FloatWritePower, run: number, now: number, current: () => Promise<boolean>): Promise<boolean> {
  const probe = owner.interruptedProbe;
  if (!probe) return false;
  const matchesTarget = () => {
    const game = getPolicyGame();
    return probe.targetRevision === tdpTargetRevision && probe.gamePid === (game?.pid ?? 0) && probe.gameBirth === String(game?.processCreated || '');
  };
  if (!matchesTarget()) { owner.interruptedProbe = undefined; return false; }
  const restorePower = { ...power, current: () => power.current() && matchesTarget() };
  const stillCurrent = async () => restorePower.current() && await current() && restorePower.current();
  if (!await stillCurrent()) return true;
  if (probe.tdp) {
    const accepted = await applyTdpLimit(probe.prior.watts, true, undefined, restorePower).catch(() => 0);
    if (!await stillCurrent()) return true;
    if (accepted <= 0 || owner.tdpSafetyReason) { owner.retryAfter = now + 3000; return true; }
    probe.tdp = false;
    owner.state = { ...owner.state, watts: accepted };
  }
  if (probe.cpu) {
    ctl = { freq: probe.prior.frequencyMHz, aggr: probe.prior.aggressiveness };
    const applied = await applyCtl(undefined, restorePower, owner, run);
    if (!await stillCurrent()) return true;
    if (!applied) { owner.retryAfter = now + 3000; return true; }
  }
  owner.interruptedProbe = undefined;
  owner.controlSampleKey = power.key;
  owner.invalidDataRecovery = undefined;
  owner.state = { ...owner.state, stable: 0, gpuBusy: false, gpuObservedAt: undefined, attempts: 0, recoverUntil: now + 5000, action: 'rollback' };
  notify();
  return true;
}

type FloatTickSample = Parameters<typeof stepContinuousFloat>[2];
function guardAges(sample: FloatTickSample): string {
  const age = (at?: number) => at && at > 0 && at <= sample.now ? Math.round(sample.now - at) : '-';
  return ' ageMs(cpu/fps/gpu)=' + age(sample.coreObservedAt) + '/' +
    age(sample.cpuOnly ? undefined : sample.observedAt) + '/' + age(sample.gpuObservedAt);
}
// Four unique, recent Windows deltas, scoped to this resident game and target.
// A repeated notification must not turn one hot interval into a vote of three.
function observeGuardPressure(owner: ContinuousFloatOwner, sample: FloatTickSample): boolean {
  const at = sample.coreObservedAt, peak = sample.peakCpu;
  const rule = guardFloorRule(automaticCpuControls(owner.bank).maxMHz);
  const healthy = sample.gameSignal === 'native' && sample.fps !== null &&
    sample.fps >= sample.target - Math.max(2, sample.target * .05);
  if (healthy || !owner.targetPid || sample.cpuOnly || sample.gameSignal === 'foreign' || sample.gameSignal === 'other' ||
      sample.losslessActive || sample.throttled || (sample.gpuBusy ?? 0) >= 90 || owner.state.trial ||
      sample.now < (owner.state.protectionBlockedUntil ?? 0) || !rule || (rule.needsGpu && !midFloorRoom(sample))) {
    owner.guardWindow = undefined;
    return false;
  }
  if (peak == null || !monitorProofFresh(at, sample.now, 2000)) return false;
  const window = owner.guardWindow ??= [];
  if (rule.needsGpu && window.length && window[0].gpu !== sample.gpuName) window.length = 0;
  if (window.length && at - window[window.length - 1].at < 500) return false;
  while (window.length && (window.length >= 4 || at - window[0].at > 6000)) window.shift();
  window.push({ at, hot: peak >= rule.hot, gpu: sample.gpuName });
  return window.length === 4 && (!rule.needsGpu || peak >= 75) && window.reduce((n, item) => n + Number(item.hot), 0) >= 3;
}

async function tickContinuous(owner: ContinuousFloatOwner, sample: Parameters<typeof stepContinuousFloat>[2], power: FloatWritePower, source?: FloatStatus['source']): Promise<void> {
  const run = floatRunId;
  const isCurrent = () => power.current() && run === floatRunId && continuousOwner === owner && !owner.revoked;
  const current = async () => isCurrent() && await owner.current() && isCurrent();
  if (!await current()) return;
  // TDP retries can be deferred for 30s. That must not extend a confirmed lift.
  if (owner.protectionUnconfirmed) {
    if (sample.now < (owner.protectionRetryAt ?? 0)) return;
  } else if (!owner.state.protection && sample.now < (owner.retryAfter ?? 0)) return;
  if (owner.interruptedProbe && !owner.tdpSafetyReason) {
    if (await restoreInterruptedFloatProbe(owner, power, run, sample.now, current)) return;
    if (!isCurrent()) return;
  }
  // Never compare a pending probe's 1% low with another measurement method.
  const sourceChanged = source !== undefined && owner.controlSource !== undefined && source !== owner.controlSource;
  const powerChanged = owner.controlSampleKey !== undefined && owner.controlSampleKey !== power.key;
  const scopeChanged = sourceChanged || powerChanged;
  const retireTrial = scopeChanged && !!owner.state.trial;
  const guard = owner.state.protection;
  // Loss of an auxiliary signal is not a safety event. Do not wait for
  // slow TDP reconciliation to handle the guard's own bounded CPU timeout.
  const revoke = guard && (powerChanged ? 'power' : owner.tdpSafetyReason || tdpLimit <= 0 ? 'tdp' :
    guard.target !== curTarget ? 'target' : sample.gameSignal === 'foreign' ? 'identity' : undefined);
  if (owner.protectionUnconfirmed || revoke) {
    const cpu = automaticCpuControls(owner.bank);
    ctl = { freq: cpu.maxMHz, aggr: cpu.aggressiveness };
    const restored = await applyCtl({ observedCpuMHzBeforeWrite: sample.cpuClockMHz ?? null, action: 'protect-return', note: 'float-protection return=' + (revoke || 'unconfirmed') + guardAges(sample) }, power, owner, run);
    if (!await current()) return;
    if (!restored) {
      owner.protectionUnconfirmed = true;
      owner.protectionRetryAt = Date.now() + 5000;
    } else {
      owner.protectionUnconfirmed = false;
      owner.protectionRetryAt = undefined;
      owner.state = finishFloatProtection(owner.bank, owner.state, Date.now());
      if (tdpLimit > 0) owner.state.watts = tdpLimit;
    }
    notify(); return;
  }
  if (scopeChanged) {
    owner.guardWindow = undefined;
    // Preserve the FPS dedup watermark and any acknowledged rollback target.
    owner.state = { ...owner.state, stable: 0, gpuObservedAt: undefined, gpuBusy: false, attempts: 0 };
    owner.invalidDataRecovery = undefined;
  }
  if (!retireTrial) {
    owner.controlSampleKey = power.key;
    if (source) owner.controlSource = source;
  }
  if (owner.tdpSafetyReason) {
    if (tdpLimit > 0 && tdpLimit < getTdpTarget(owner.safeTdp, owner.bank.auto.saving)) {
      const accepted = await applyTdpLimit(owner.safeTdp, true, undefined, power).catch(() => 0);
      if (isCurrent() && accepted !== owner.safeTdp) owner.retryAfter = sample.now + 30000;
      return; // Restore an acknowledged under-floor value, never optimize on missing FPS.
    }
    const recovery = reconcileInvalidFloatData(owner, sample, power);
    if (recovery && await recovery) return;
    const at = sample.observedAt;
    const valid = typeof sample.fps === 'number' && Number.isFinite(sample.fps) && sample.fps > 0 &&
      typeof sample.cpuBusy === 'number' && Number.isFinite(sample.cpuBusy) && sample.cpuBusy >= 0 && sample.cpuBusy <= 100 &&
      monitorProofFresh(at, sample.now, 6000) && at! > (owner.state.observedAt ?? 0) && Number.isFinite(owner.safeTdp);
    if (!valid) return;
    if (tdpLimit !== owner.safeTdp) {
      const accepted = await applyTdpLimit(owner.safeTdp, true, undefined, power).catch(() => 0);
      if (!isCurrent()) return;
      if (accepted !== owner.safeTdp) { owner.retryAfter = sample.now + 30000; return; }
    }
    owner.tdpSafetyReason = undefined;
    owner.state = { ...owner.state, watts: owner.safeTdp, trial: null, stable: 0, recoverUntil: sample.now + 5000 };
    notify(); return;
  }
  if (tdpLimit <= 0 && !retireTrial) {
    if (owner.invalidDataRecovery) { const recovery = reconcileInvalidFloatData(owner, sample, power); if (recovery && await recovery) return; }
    const accepted = await applyTdpLimit(owner.bank.tdp, false, undefined, power).catch(() => {
      if (isCurrent() && !owner.revoked) tdpLimit = 0;
      return 0;
    });
    if (!await current()) return;
    if (accepted <= 0) { if (!owner.tdpSafetyReason || tdpLimit <= 0) owner.retryAfter = sample.now + (owner.tdpSafetyReason ? 30000 : 3000); return; }
    owner.state = { ...owner.state, watts: accepted, trial: null, stable: 0, recoverUntil: sample.now + 5000 };
    return;
  }
  const enabled = owner.bank.auto.floatProtection === true;
  // A full guard may step down into a middle-band floor, but it cannot
  // bypass that floor's pressure window just because the old lift was larger.
  if (enabled && !scopeChanged && !sample.cpuOnly && (!guard || (!guard.floor && guardFloorRule(guard.baseMHz)?.needsGpu)))
    sample.floorReady = observeGuardPressure(owner, sample);
  // An invalid Low or missing PM packet pauses savings, not an admitted
  // guard. Evaluate only that exception ahead of the old invalid-data path.
  const candidate = enabled && !guard && !sample.cpuOnly && (sample.low === null || sample.fps === null)
    ? stepContinuousFloat(owner.bank, owner.state, sample, scopeChanged) : undefined;
  if (!guard && !candidate?.protection && !retireTrial && !sample.cpuOnly) {
    const recovery = reconcileInvalidFloatData(owner, sample, power);
    if (recovery && await recovery) return;
  }
  const prior = owner.state;
  const next = candidate?.protection ? candidate : stepContinuousFloat(owner.bank, prior, sample, guard ? powerChanged : scopeChanged);
  if (next.protection) owner.invalidDataRecovery = undefined;
  if (next.protection?.floor || (guard && !next.protection)) owner.guardWindow = undefined;
  if (!await current()) return;
  const game = getPolicyGame();
  const probe: InterruptedFloatProbe | undefined = next.trial && next.trial !== prior.trial ? {
    targetRevision: tdpTargetRevision, gamePid: game?.pid ?? 0, gameBirth: String(game?.processCreated || ''), prior, tdp: false, cpu: false,
  } : undefined;
  try {
    if (next.watts !== prior.watts || (retireTrial && prior.trial?.axis !== 'cpu' && tdpLimit !== next.watts)) {
      const accepted = await applyTdpLimit(next.watts, false, undefined, power, probe && (() => { probe.tdp = true; })).catch(() => {
        if (isCurrent() && !owner.revoked) tdpLimit = 0;
        return 0;
      });
      if (!isCurrent()) return;
      if (accepted <= 0) { owner.retryAfter = sample.now + 3000; return; }
      if (owner.tdpSafetyReason) return;
      next.watts = accepted;
      if (!guard && next.protection) constrainPendingApuGuard(owner.bank, next);
    }
    if (!await current()) return;
    // A newly identified iGPU or an accepted TDP edit may change only
    // the minimum at the next review. Never rewrite on an unchanged lease.
    const minChanged = next.protection && guard && (guard.apuWatts !== next.protection.apuWatts || guard.floor !== next.protection.floor) &&
      guardedCpuResponse(owner.bank, prior.frequencyMHz, guard).minState !==
      guardedCpuResponse(owner.bank, next.frequencyMHz, next.protection).minState;
    if (minChanged || next.frequencyMHz !== prior.frequencyMHz || next.aggressiveness !== prior.aggressiveness) {
      ctl = { freq: next.frequencyMHz, aggr: next.aggressiveness };
      const guarding = !!(next.protection || prior.protection);
      const submitted = guarding ? () => { owner.protectionUnconfirmed = true; } : probe && (() => { probe.cpu = true; });
      const shared = next.protection?.apuWatts !== undefined
        ? ' apuW=' + next.protection.apuWatts + ' gpu=' + (sample.gpuBusy ?? '-') +
          ' min=' + guardedCpuResponse(owner.bank, next.frequencyMHz, next.protection).minState : '';
      const reason = !guard ? next.protection?.floor ? 'floor' : sample.cpuOnly ? 'daily' : 'deficit' :
        next.action === 'protect-cpu' ? 'reboost' : sample.throttled ? 'thermal' : sample.losslessActive ? 'generated' :
        sample.now - guard.lastCpuAt >= GUARD_CPU_TIMEOUT_MS ? 'cpu-timeout' :
        next.returnReason ?? (minChanged && next.frequencyMHz === prior.frequencyMHz ? 'apu-min' : next.protection ? 'step' : 'base');
      if (!await applyCtl({ observedCpuMHzBeforeWrite: sample.cpuClockMHz ?? null, action: next.action,
        ...(guarding ? { note: `float-protection baseMHz=${automaticCpuControls(owner.bank).maxMHz} level=${next.protection?.level ?? 0} reason=${reason}${shared}${guardAges(sample)}` } : {})
      }, power, owner, run, submitted, next.protection)) {
        ctl = { freq: prior.frequencyMHz, aggr: prior.aggressiveness };
        if (!await current()) return;
        if (next.action === 'probe-both' && next.watts < prior.watts) {
          // The CPU half failed: undo the acknowledged TDP half once. Do not
          // retain a joint success or keep lowering on a partial write receipt.
          const restored = await applyTdpLimit(prior.watts, true, undefined, power).catch(() => {
            if (isCurrent() && !owner.revoked) tdpLimit = 0;
            return 0;
          });
          if (!await current()) return;
          owner.state = { ...prior, watts: restored > 0 ? restored : prior.watts, trial: null, stable: 0,
            savingBackoff: true, probeMHz: 100, cpuBlockedUntil: sample.now + 5000,
            tdpBlockedUntil: sample.now + 5000, recoverUntil: sample.now + 5000, action: 'rollback' };
        } else owner.state = { ...prior, watts: tdpLimit > 0 ? tdpLimit : prior.watts };
        if (owner.protectionUnconfirmed) owner.protectionRetryAt = Date.now() + 5000;
        else owner.retryAfter = guarding ? Date.now() + 5000 : sample.now + 3000;
        notify(); return;
      }
      // Time steps from ACK, not from an earlier sensor packet or queued request.
      if (next.protection) next.protection.changedAt = Date.now();
      else if (guarding) Object.assign(next, finishFloatProtection(owner.bank, next, Date.now()));
    }
    if (!await current()) return;
    owner.protectionUnconfirmed = false;
    owner.state = next;
    owner.controlSampleKey = power.key;
    if (source) owner.controlSource = source;
  } finally {
    // The old receipt cannot publish state. A submitted write may still need restoring.
    if (probe && (probe.tdp || probe.cpu) && owner.state !== next && !power.current() &&
        continuousOwner === owner && run === floatRunId && !owner.revoked && probe.targetRevision === tdpTargetRevision)
      owner.interruptedProbe = probe;
  }
  if (tdpLimit > 0 && !owner.state.trial && sample.fps !== null && owner.state.observedAt !== prior.observedAt) await owner.applyCore(next.watts, power);
  if (!isCurrent()) return;
  lastTdpAction = next.watts < prior.watts ? 'down-tdp' : next.watts > prior.watts ? 'up-tdp' : 'hold';
  const cpuBefore = prior.frequencyMHz || Infinity, cpuAfter = next.frequencyMHz || Infinity;
  lastAction = cpuAfter < cpuBefore || next.aggressiveness < prior.aggressiveness ? 'down-freq' :
    cpuAfter > cpuBefore || next.aggressiveness > prior.aggressiveness ? 'up-freq' : 'hold';
  notify();
}

/** Missing control data pauses savings, but never abandons the committed TDP.
 * Only the invalid branch compares receipts; healthy ticks do no maintenance. */
function reconcileInvalidFloatData(owner: ContinuousFloatOwner, sample: Parameters<typeof stepContinuousFloat>[2], power: FloatWritePower): boolean | Promise<boolean> {
  // An owner admitted without a game has no missing game telemetry to recover.
  // Preserve its original fresh-power overshoot protection instead.
  if (owner.bank.auto.saving === 'none' || owner.targetPid === 0 && getPolicyGame() === null) { owner.invalidDataRecovery = undefined; return false; }
  const valid = sample.fps !== null && Number.isFinite(sample.fps) && sample.fps > 0 &&
    sample.low !== null && Number.isFinite(sample.low) && sample.low > 0 &&
    sample.cpuBusy !== null && Number.isFinite(sample.cpuBusy) && sample.cpuBusy >= 0 && sample.cpuBusy <= 100 &&
    monitorProofFresh(sample.observedAt, sample.now, 6000) && monitorProofFresh(sample.lowObservedAt, sample.now, 6000);
  if (valid) {
    if (owner.invalidDataRecovery) {
      owner.invalidDataRecovery = undefined;
      owner.state = { ...owner.state, watts: tdpLimit > 0 ? tdpLimit : owner.safeTdp, trial: null, stable: 0, recoverUntil: sample.now + 5000 };
    }
    return false;
  }
  if (!owner.invalidDataRecovery) {
    owner.invalidDataRecovery = beginInvalidTdpRecovery(sample.now);
    // An existing trial already has its original ten-second safety deadline.
    // The slow fallback must not extend that deadline while debouncing loss.
    if (owner.state.trial) owner.invalidDataRecovery.nextCheck = owner.invalidDataRecovery.nextWrite =
      Math.min(owner.invalidDataRecovery.nextCheck, owner.state.trial.at + 10000);
  }
  const recovery = owner.invalidDataRecovery;
  if (sample.now < recovery.nextCheck) return true;
  recovery.nextCheck = sample.now + 60000;
  const game = getPolicyGame();
  if (!game || game.pid !== owner.targetPid || String(game.processCreated || '') !== owner.targetCreated || owner.revoked || owner.tdpEditPaused || continuousOwner !== owner) return true;
  // The sole owner's full committed budget is the UI target; never a prior
  // savings trial, stale tdp.txt, measured package power or selectable ceiling.
  if (sample.now < recovery.nextWrite && tdpLimit === owner.safeTdp) return true;
  return writeInvalidFloatTdp(owner, recovery, sample.now, power);
}
async function writeInvalidFloatTdp(owner: ContinuousFloatOwner, recovery: InvalidTdpRecovery, now: number, power: FloatWritePower): Promise<boolean> {
  const run = floatRunId, revision = tdpTargetRevision;
  const current = () => power.current() && continuousOwner === owner && run === floatRunId && revision === tdpTargetRevision &&
    !owner.revoked && !owner.tdpEditPaused && owner.current.isCurrent?.() !== false && owner.invalidDataRecovery === recovery &&
    getPolicyGame()?.pid === owner.targetPid && String(getPolicyGame()?.processCreated || '') === owner.targetCreated;
  if (!current() || !await owner.current() || !current()) return true;
  const accepted = await applyTdpLimit(owner.safeTdp, true, current, power).catch(() => 0);
  if (!current()) return true;
  finishInvalidTdpRecovery(recovery, now, accepted === owner.safeTdp);
  if (accepted > 0) owner.state = { ...owner.state, watts: accepted, trial: null, stable: 0 };
  return true;
}

export async function enableContinuousFloat(bank: ContinuousSideControls, side: ControlSide, target: number,
  current: () => Promise<boolean>, applyCore: (watts: number, power: FloatWritePower) => Promise<void>,
  initialTdp?: { requested: number; accepted: number }, onTdpAccepted?: ContinuousFloatOwner['onTdpAccepted'],
  power = captureFloatWritePower()): Promise<void> {
  const generation = getSettingsGeneration();
  if (!bank || bank.cpuValid === false || bank.tdpValid === false || !Number.isFinite(bank.tdp) || bank.tdp < floatTdpMinimum() || bank.tdp > getTdpHardwareMaximum()) {
    if (continuousOwner) { continuousOwner.tdpSafetyReason = '启动目标无效，保留原TDP并等待有效数据'; notify(); }
    return;
  }
  if (!power?.current()) return;
  const retirement = disableFloat();
  // Closing advances the run ID synchronously, before draining old work.
  const retiredRun = floatRunId;
  const startupCurrent = () => floatRunId === retiredRun && getSettingsGeneration() === generation && power.current();
  await retirement;
  if (!startupCurrent() || !await current() || !startupCurrent()) return;
  const cpu = automaticCpuControls(bank);

  const receipt = initialTdp && Number.isFinite(initialTdp.requested) && Number.isFinite(initialTdp.accepted) &&
    initialTdp.accepted >= floatTdpMinimum() && initialTdp.accepted <= Math.min(bank.tdp, initialTdp.requested, getTdpHardwareMaximum()) && initialTdp.accepted >= getTdpTarget(bank.tdp, bank.auto.saving) ? initialTdp : undefined;
  const owner: ContinuousFloatOwner = { bank: structuredClone(bank), safeTdp: receipt?.accepted ?? bank.tdp, side, current, applyCore, initialTdp: receipt, onTdpAccepted, tdpSafetyReason: initialTdp && !receipt ? '启动TDP回执无效，保留设定目标并等待有效数据' : undefined, targetPid: getPolicyGame()?.pid || 0, targetCreated: String(getPolicyGame()?.processCreated || ''),
    state: { watts: bank.tdp, frequencyMHz: cpu.maxMHz, aggressiveness: cpu.aggressiveness, stable: 0, lastDown: Date.now(), recoverUntil: 0 } };
  await startFloatRuntime(target, owner, bank.auto.saving, false, power);
}


type FloatCpuSampleEvidence = { note?: string; observedCpuMHzBeforeWrite: number | null; action?: ContinuousFloatState['action'] };
interface FloatCpuRequest {
  params: PowerParams;
  owner: ContinuousFloatOwner;
  runId: number;
  power: FloatWritePower;
  evidence?: FloatCpuSampleEvidence;
  protection?: FloatCpuProtection;
  onSubmit?: () => void;
  applied: boolean;
}

async function applyCtl(evidence?: FloatCpuSampleEvidence, power = captureFloatWritePower(), owner = continuousOwner, runId = floatRunId, onSubmit?: () => void, protection?: FloatCpuProtection): Promise<boolean> {
  // Every active float owner is continuous. There is no legacy profile branch
  // that can write a second CPU/TDP policy.
  if (!owner || owner.revoked || !power?.current() || runId !== floatRunId || owner !== continuousOwner) return false;
  const cpu = protection ? guardedCpuResponse(owner.bank, ctl.freq, protection) : automaticCpuControls(owner.bank);
  const side = owner.side;
  const params: PowerParams = {
    acFreq: ctl.freq,
    dcFreq: ctl.freq,
    acTurbo: cpu.turbo,
    dcTurbo: cpu.turbo,
    acAggr: ctl.aggr,
    dcAggr: ctl.aggr,
    acMinState: cpu.minState,
    dcMinState: cpu.minState,
    sides: [side],
    restoreMaxState: false,
  };

  const request: FloatCpuRequest = { params, owner, runId, power, evidence, onSubmit, protection, applied: false };
  // Coalesce to the latest target. Each caller reads its own result, including
  // requests replaced in the queue before dispatch.
  ctlApplyPending = request;
  if (!ctlApplyRunning) {
    ctlApplyRunning = true;
    ctlApplyQueue = drainFloatCpuWrites();
  }
  await ctlApplyQueue;
  return request.applied && power.current();
}

async function drainFloatCpuWrites(): Promise<void> {
  try {
    while (ctlApplyPending) {
      const { owner, runId, params, power, evidence, protection } = ctlApplyPending;
      const request = ctlApplyPending;
      ctlApplyPending = null;
      const guardCurrent = () => {
        if (!protection) return true;
        const game = getPolicyGame();
        const sameOwner = owner.targetPid ? game?.pid === owner.targetPid && !!owner.targetCreated &&
          game.processCreated === owner.targetCreated : !game;
        const expected = guardedCpuResponse(owner.bank, params.acFreq, protection);
        return params.acAggr === expected.aggressiveness && params.dcAggr === expected.aggressiveness &&
          params.acMinState === expected.minState && params.dcMinState === expected.minState &&
          params.acTurbo === expected.turbo && params.dcTurbo === expected.turbo &&
          !owner.tdpEditPaused && sameOwner && !!protection.cpuOnly === (!owner.targetPid || curTarget === 0) &&
          curTarget === protection.target &&
          (evidence?.action !== 'protect-cpu' || Date.now() - protection.startedAt < 2000) &&
          floatProtectionMHz(owner.bank, protection, Date.now()) === params.acFreq && params.acFreq === params.dcFreq;
      };
      const isCurrent = () => runId === floatRunId && (starting || timer !== null) && continuousOwner === owner && !owner.revoked &&
        power.current() && (owner.current.isCurrent?.() ?? true) && guardCurrent();
      const current = async () => isCurrent() && await owner.current().catch(() => false) && isCurrent();
      if (!await current()) continue;
      // A slow TDP recovery or queued owner check must not turn an old
      // pressure sample into a new lift, including a renewed upward step.
      if (protection && evidence?.action === 'protect-cpu' && Date.now() >= protection.triggerUntil) continue;
      request.onSubmit?.();
      const trace: import('./yeman').CpuPolicyTrace = {};
      const guardWrite = !!protection || evidence?.action === 'protect-return';
      const started = guardWrite ? performance.now() : 0;
      const applied = await applyFloatPowerParams(params, { trace, maxMHz: protection ? params.acFreq : automaticCpuControls(owner.bank).maxMHz,
        isCurrent, power }).catch(() => false);
      const batchEnd = guardWrite ? performance.now() : 0;
      const activationReceipt = applied && isCurrent()
        ? await reactivateFloatPolicyAfterWrite(power, current, trace.cpuPolicyBatchId, guardWrite) : 'not-requested';
      request.applied = applied && isCurrent() && (!guardWrite || activationReceipt === 'command-ack');
      if (evidence && isCurrent()) observePerformanceReceipt('performance.float-cpu', { source: 'autofloat',
        requestedMode: owner.side, maxMHz: params.acFreq, aggressiveness: params.acAggr,
        cpuReceipt: applied ? 'batch-ack' : 'batch-unconfirmed', activationReceipt,
        ...(guardWrite ? { bias: owner.bank.auto.bias } : {}),
        ...trace, ...evidence,
        ...(guardWrite && evidence.note ? { note: evidence.note + ' cmdMs(batch/refresh)=' +
          Math.round(batchEnd - started) + '/' + (activationReceipt === 'not-requested' ? '-' : Math.round(performance.now() - batchEnd)) } : {}),
        policyGamePid: owner.targetPid || null, policyGameBirth: owner.targetCreated || null,
        verificationScope: 'policy-commands-and-pre-write-monitor-sample' });
    }
  } finally {
    ctlApplyRunning = false;
  }
}

async function reconcileFloatTdp(owner: ContinuousFloatOwner, view: MonitorSnapshotView | null, power: FloatWritePower): Promise<boolean> {
  const now = Date.now(), game = getPolicyGame();
  const health = owner.tdpHealth ??= { writtenAt: now, observedAt: 0, highSince: 0, retryAt: 0 };
  if (health.observationKey !== power.key) {
    health.observationKey = power.key;
    health.observedAt = 0;
    health.highSince = 0;
  }
  if ((owner.targetPid ? game?.pid !== owner.targetPid : game !== null) || owner.revoked || owner.tdpEditPaused) {
    health.highSince = 0; return false;
  }
  const top = view?.top;
  // Prefer the existing producer timestamp when supplied. A fast packet must
  // not turn an old sensor value into several independent observations.
  const at = view?.fps?.hardwareObservedAt || top?.ts;
  const powerKnown = !!top && !view?.hwDown && !top.hwDown && top.cpuPowerValid !== false &&
    monitorProofFresh(top.ts, now, 6000) && monitorProofFresh(at, now, 6000) && at! <= top.ts && typeof top.tdpW === 'number' && Number.isFinite(top.tdpW) && top.tdpW >= 0;
  const target = Math.min(tdpLimit, owner.safeTdp);
  if (!Number.isFinite(target) || target < floatTdpMinimum() || target > owner.safeTdp) return false;
  let overdue = false;
  if (powerKnown) {
    if (at! <= health.observedAt) return false;
    const interrupted = at! - health.observedAt > 6000;
    health.observedAt = at!;
    // Normal boost/ripple is not a failed limit. Require a sustained, material
    // overshoot; this does not use package power as a replacement TDP receipt.
    if (top!.tdpW > target + Math.max(3, target * .15)) {
      if (!health.highSince || interrupted) health.highSince = at!;
      overdue = at! - health.highSince >= 6000 && now - health.writtenAt >= 6000;
    } else health.highSince = 0;
  } else {
    health.highSince = 0;
    // Missing power is not zero, proof of a bad limit, or permission to write.
    // Hold the last valid TDP and wait for real samples; no blind renewal.
    overdue = false;
  }
  if (!overdue || now < health.retryAt || now < (owner.retryAfter ?? 0)) return false;
  const run = floatRunId, revision = tdpTargetRevision;
  const current = () => power.current() && run === floatRunId && revision === tdpTargetRevision && continuousOwner === owner && !owner.revoked && !owner.tdpEditPaused;
  if (!current() || !await owner.current() || !current()) return false;
  health.retryAt = now + 30000; health.highSince = 0;
  const accepted = await applyTdpLimit(target, true, undefined, power).catch(() => {
    if (current()) tdpLimit = 0;
    return 0;
  });
  if (!current()) return true;
  if (accepted <= 0) owner.retryAfter = now + 30000;
  else owner.state = { ...owner.state, watts: accepted };
  return true; // One hardware axis per tick; do not derive CPU/core work here.
}

let tickWork: Promise<void> | null = null;
let pendingControlSnapshot: { view: MonitorSnapshotView | null; run: number; power: FloatWritePower } | null = null;
function tick(published?: MonitorSnapshotView | null): Promise<void> {
  const power = captureFloatWritePower();
  if (!power) return Promise.resolve();
  if (published !== undefined) lastControlPush = { key: power.key, at: Date.now() };
  // Native notifications must not start a parallel writer while an old read or
  // hardware request is pending. Retain only the newest admitted observation.
  if (tickWork) {
    if (published !== undefined) pendingControlSnapshot = { view: published, run: floatRunId, power };
    return tickWork;
  }
  const run = floatRunId;
  pendingControlSnapshot = null;
  const work = (async () => {
    await tickOnce(published, power);
    while (pendingControlSnapshot) {
      const next = pendingControlSnapshot; pendingControlSnapshot = null;
      if (next.run !== run || run !== floatRunId) break;
      await tickOnce(next.view, next.power);
    }
  })();
  tickWork = work;
  void work.finally(() => {
    if (tickWork === work) { tickWork = null; pendingControlSnapshot = null; }
  }).catch(() => {});
  return work;
}
async function tickOnce(published: MonitorSnapshotView | null | undefined, power: FloatWritePower): Promise<void> {
  if (!power.current() || tickRunning || continuousOwner?.revoked || continuousOwner?.tdpEditPaused) return;
  tickRunning = true;
  try {
    const readRun = floatRunId, readDir = PC_DIR, readEpoch = monitorSnapshotEpoch();
    const readCurrent = () => power.current() && readRun === floatRunId && readDir === PC_DIR && readEpoch === monitorSnapshotEpoch();
    const readAt = performance.now(), readWallAt = Date.now();
    const view = published === undefined ? await readMonitorSnapshot() : published;
    if (!readCurrent()) return;
    lastControlObservation = { key: power.key, at: Date.now() };
    const st = statusFromSnapshot(view);
    lastStatus = st;
    if (Date.now() - hwinfoPollTs > 2000) {
      void ensureHwiNfo(readCurrent, { view, startedAt: readAt, wallStartedAt: readWallAt })
        .then(() => { if (readCurrent()) notify(); }).catch(() => {});
    }
    if (!continuousOwner) {
      lastAction = 'idle'; lastTdpAction = 'idle'; notify(); return;
    }
    // A due TDP reassertion consumes the entire tick. Never let it delay
    // an expired CPU exception or a thermal return.
    const activeGuard = continuousOwner.state.protection;
    const urgentReturn = activeGuard && (floatProtectionMHz(continuousOwner.bank, activeGuard, Date.now()) === null ||
      view?.top?.thermalThrottleFound === true && (view.top.thermalThrottleNow ?? -1) > 0);
    if (!urgentReturn && !continuousOwner.protectionUnconfirmed && !continuousOwner.interruptedProbe &&
        !continuousOwner.invalidDataRecovery && await reconcileFloatTdp(continuousOwner, view, power)) {
      if (readCurrent()) notify();
      return;
    }
    if (!readCurrent()) return;
    const top = view?.top, now = Date.now(), game = getPolicyGame();
    const cpuOnly = continuousOwner.bank.auto.floatProtection === true && (curTarget === 0 || !continuousOwner.targetPid) &&
      (continuousOwner.targetPid ? game?.pid === continuousOwner.targetPid && !!continuousOwner.targetCreated &&
        game.processCreated === continuousOwner.targetCreated : !game);
    const cpuBusy = monitorCpuFresh(top, now, false, true) ? top!.cpuUsage : null;
    const hardwareFresh = !!top && !view?.hwDown && !top.hwDown && monitorProofFresh(top.ts, now, 6000);
    // Only the confirmed selected adapter; legacy multi-GPU maxima cannot establish ownership.
    const gpu = hardwareFresh && top!.gpuSelectionPresent === true && top!.gpuName &&
      typeof top!.gpuUsagePct === 'number' && Number.isFinite(top!.gpuUsagePct) && top!.gpuUsagePct >= 0 && top!.gpuUsagePct <= 100 ? top!.gpuUsagePct : null;
    // Reuse the Windows per-logical-processor deltas already delivered with
    // this snapshot. No new monitor demand, timer, logger or hardware read.
    let peakCpu: number | null = null;
    const gpuProofAt = view?.fps?.hardwareObservedAt ?? top?.ts;
    if (continuousOwner.bank.auto.floatProtection === true && cpuBusy !== null && top?.coreUsage?.length &&
        top.coreUsageTs === top.cpuUsageTs && monitorProofFresh(top.coreUsageTs, now, 2000)) {
      for (const value of top.coreUsage) {
        if (value === null || !Number.isFinite(value) || value < 0 || value > 100) { peakCpu = null; break; }
        peakCpu = Math.max(peakCpu ?? 0, value);
      }
    }
    // Same explicit HWiNFO class prefix as native monitor_gpu_selection.h.
    // Do not infer UMA from AMD/Intel, TDP, a slot number or shared memory.
    const label = continuousOwner.bank.auto.floatProtection === true && hardwareFresh &&
      top!.gpuSelectionPresent === true ? top!.gpuName : null;
    const integratedGpu = !label ? undefined : /^igpu /i.test(label) ? true :
      /^[de]gpu /i.test(label) ? false : undefined;
    const gpuObservedAt = gpu === null ? undefined :
      peakCpu !== null && gpuProofAt !== undefined ? Math.min(gpuProofAt, top!.ts) : top!.ts;
    if (cpuOnly) {
      await tickContinuous(continuousOwner, { now, cpuOnly: true, fps: null, low: null, target: curTarget,
        minimum: getTdpHardwareMinimum(), cpuBusy, peakCpu, gpuBusy: gpu, gpuObservedAt, integratedGpu, observedAt: top?.coreUsageTs,
        coreObservedAt: top?.coreUsageTs, throttled: top?.thermalThrottleFound === true && (top.thermalThrottleNow ?? -1) > 0,
        losslessActive: !!game && st?.losslessActive === true }, power).catch(() => {});
      return;
    }
    // Keep independently stamped Windows pressure on a missing game packet.
    // A different game, LS frames or an external origin never grants a floor.
    const raw = top?.displayedFramerate;
    const sameGame = !!game && game.pid === continuousOwner.targetPid && !!continuousOwner.targetCreated &&
      game.processCreated === continuousOwner.targetCreated;
    const foreign = continuousOwner.bank.auto.floatProtection === true &&
      (!sameGame || !!raw && (raw.pid !== game.pid || raw.processCreated !== game.processCreated));
    const throttled = top?.thermalThrottleFound === true && (top.thermalThrottleNow ?? -1) > 0;
    if (!st || st.idle || !game || !st.game || !st.processCreated || foreign || st.pid !== continuousOwner.targetPid || st.processCreated !== game?.processCreated) {
      const gap = !st || st.idle;
      await tickContinuous(continuousOwner, { now, fps: null, low: null, target: curTarget, minimum: getTdpHardwareMinimum(),
        gameSignal: foreign || !gap ? 'foreign' : raw && raw.source !== 'pm-game-app' ? 'other' : 'gap',
        cpuBusy, peakCpu, coreObservedAt: top?.coreUsageTs, gpuBusy: gpu, gpuObservedAt, integratedGpu, gpuName: label || undefined, throttled,
        losslessActive: raw?.losslessActive === true || raw?.source === 'rtss-game-frames' }, power).catch(() => {});
      if (gap && readCurrent()) { lastAction = 'wait'; lastTdpAction = 'wait'; notify(); }
      return;
    }
    await tickContinuous(continuousOwner, { now, fps: st.fps, losslessActive: st.losslessActive, low: st.fps1 > 0 ? st.fps1 : null, target: curTarget,
      peakCpu, coreObservedAt: top?.coreUsageTs, throttled, gameSignal: st.source === 'pm-game-app' ? 'native' : 'other',
      minimum: getTdpHardwareMinimum(), cpuBusy, gpuBusy: gpu, observedAt: st.observedAt ?? st.ts,
      lowObservedAt: st.fps1ObservedAt ?? st.ts, gpuObservedAt, integratedGpu, gpuName: label || undefined,
      cpuClockMHz: hardwareFresh && top!.cpuClockValid !== false && top!.freqMhz > 0 ? top!.freqMhz : null }, power, st.source).catch(() => {});
  } finally {
    tickRunning = false;
  }
}

// 帧数目标是固定值：开启（含程序启动自动启用）时立即把 RTSS 锁帧应用到目标值。
let floatRtssLinked = true; // legacy direct-float callers; performance/standalone FPS explicitly detach it
export function setFloatRtssLinked(linked:boolean):void {
  floatRtssLinked=linked;
  if(!linked)cancelPendingRtssSync();
}
type FloatRtssWrite = { power: FloatWritePower; current(): boolean };
let rtssIntent = 0;
let rtssSyncQueue: Promise<void> = Promise.resolve();
function beginRtssSync(power = captureFloatWritePower()): FloatRtssWrite | null {
  cancelPendingRtssSync();
  const intent = rtssIntent;
  if (!floatRtssLinked || !power?.current()) return null;
  const generation = getSettingsGeneration();
  return { power, current: () => intent === rtssIntent && floatRtssLinked && getSettingsGeneration() === generation && power.current() };
}
async function syncRtssLimit(target: number, request: FloatRtssWrite | null): Promise<void> {
  if (!request?.current()) return;
  const next = rtssSyncQueue.then(async () => {
    try {
      if (request.current()) await setRtssLimit(target, request.current, undefined, request.power.scope, false, request.power.publication);
    } catch {
      /* 忽略：RTSS 不可用不影响其它流程 */
    }
  });
  rtssSyncQueue = next.catch(() => {});
  await next;
}

// 目标切换采用短尾随防抖：UI 立即更新，连续切档只重载最后一个 RTSS 目标。
const RTSS_SYNC_SETTLE_MS = 120;
let rtssSyncTimer: number | null = null;
export function cancelPendingRtssSync(): void {
  ++rtssIntent;
  if (rtssSyncTimer !== null) {
    window.clearTimeout(rtssSyncTimer);
    rtssSyncTimer = null;
  }
}

function scheduleRtssSync(target: number, request: FloatRtssWrite | null): void {
  if (!request?.current()) return;
  const timer = rtssSyncTimer = window.setTimeout(() => {
    if (rtssSyncTimer !== timer) return;
    rtssSyncTimer = null;
    void syncRtssLimit(target, request).catch(() => {});
  }, RTSS_SYNC_SETTLE_MS);
}

// 外围能力初始化不参与 CPU 浮动的首个写入。
// TDP、RTSS、native 监控或 HWiNFO 任一异常，都只能影响各自功能，不能阻止
// CPU 三类参数先通过 powercfg 写入并激活。
async function initializeFloatPeripherals(owner: ContinuousFloatOwner, target: FpsTarget, power: FloatWritePower,
  rtss: FloatRtssWrite | null, isCurrent: () => boolean, ownsRun: () => boolean): Promise<void> {
  try {
    if (!isCurrent()) return;
    const targetRevision = tdpTargetRevision;
    const receipt = owner.initialTdp;
    // The submitted bank is already the target. Storage is neither a new
    // instruction nor an applied receipt, especially when a read fails.
    const requested = receipt?.requested ?? owner.bank.tdp;
    const capability = await getTdpExecutionCapability().catch(() => null);
    if (!isCurrent()) return;
    if (capability?.ready && targetRevision === tdpTargetRevision) {
      const target = resolveTdpTarget(owner.bank.tdp, capability);
      const vendor = (capability.cpuFamily === 'intel-arc-g3' || capability.cpuFamily === 'intel-arc-g3-extreme') ? 'intel' : await detectVendor().catch(() => 'unknown' as Vendor);
      if (!isCurrent() || targetRevision !== tdpTargetRevision) return;
      tdpRequestedMax = requested;
      tdpOriginal = receipt?.accepted ?? 0;
      tdpMax = tdpOriginal;
      if (!Number.isFinite(target.effectiveW) || target.effectiveW > owner.safeTdp || target.effectiveW < floatTdpMinimum()) {
        owner.tdpSafetyReason = '初始化TDP越过设定区间，已暂停浮动'; return;
      }
      owner.bank.tdp = owner.safeTdp = receipt?.accepted ?? target.effectiveW;
      // Missing write acknowledgement stays unknown on every transport. The
      // existing tick will submit the intact full target once, before savings.
      tdpLimit = tdpOriginal;
      tdpVendor = vendor;
    }
    if (!isCurrent()) return;

    // Only initialize the limit after confirming the profile can be read.
    const original = rtss?.current() ? await readRtssLimit(rtss.current).catch(() => null) : null;
    if (!isCurrent()) return;
    if (original !== null && Number.isInteger(original) && original >= 0) await syncRtssLimit(target, rtss);

    if (!isCurrent()) return;
    await startMonitor().catch(() => {});
    if (!isCurrent()) return;
    // Await only inside the background initializer. enableFloat itself has
    // already returned after CPU powercfg writes are complete.
    await ensureTdpDaemon().catch(() => {});
    if (!isCurrent()) return;
    if (!isCurrent()) return;
    if (capability?.selected && tdpOriginal > 0 && tdpLimit === 0) await applyTdpLimit(tdpOriginal, false, undefined, power).catch(() => {});
    if (!isCurrent()) return;
    void ensureHwiNfo(isCurrent).then(() => { if (isCurrent()) notify(); }).catch(() => {});
  } catch {
    // 外围初始化是 best-effort；CPU 参数已经在进入此函数前完成写入。
  } finally {
    // A resident run still needs samples after Ready is republished. The monitor
    // broker owns the permit for dispatch and can carry this demand across sleep.
    if (ownsRun() && !fpsDemandRelease) await startMonitor().catch(() => {});
  }
}

// 唯一浮动运行入口。旧页面的 enableFloat 只保留为参数适配器，
// 实际监控、TDP、CPU、恢复和 AC/DC 门控全部走这个连续运行时。
async function startFloatRuntime(target: FpsTarget, owner: ContinuousFloatOwner, tdpStrategy: TdpFloatStrategy, persistLegacy: boolean, power: FloatWritePower | null): Promise<void> {
  // Protection alone never acquires the frame limiter.
  const protectionOnly = owner.bank.auto.floatProtection === true && (target === 0 || tdpStrategy === 'none');
  const rtss = !protectionOnly && (!starting && timer === null || target <= 0) && power?.current() ? beginRtssSync(power) : null;
  continuousOwner = owner;
  curTarget = target;
  curProfile = 'none';
  curTdpStrategy = tdpStrategy;
  if (persistLegacy) {
    const run = floatRunId, generation = getSettingsGeneration();
    await writeConfig();
    if (floatRunId !== run || getSettingsGeneration() !== generation || continuousOwner !== owner) return;
  }
  if (target <= 0 && owner.bank.auto.floatProtection !== true) {
    if (timer !== null || starting) await disableFloatRuntime(rtss);
    else { await syncRtssLimit(0, rtss); notify(); }
    return;
  }
  if (timer !== null || starting || !power?.current()) return;
  starting = true;
  const runId = ++floatRunId;
  const ownsRun = () => runId === floatRunId && continuousOwner === owner && !owner.revoked;
  const isCurrent = () => ownsRun() && power.current();
  try {
    snapshot = null;
    void readPowerParams().then((value) => {
      if (isCurrent() && (starting || timer !== null)) snapshot = value;
    }).catch(() => {});
    tdpMode = owner.side;
    const cpu = automaticCpuControls(owner.bank);
    ctl = { freq: cpu.maxMHz, aggr: cpu.aggressiveness };
    owner.state = { ...owner.state, frequencyMHz: cpu.maxMHz, aggressiveness: cpu.aggressiveness };
    ++tdpTargetRevision;
    tdpRequestedMax = owner.initialTdp?.requested ?? 0;
    tdpOriginal = owner.initialTdp?.accepted ?? 0;
    tdpMax = tdpOriginal;
    tdpLimit = tdpOriginal;
    owner.tdpHealth = { writtenAt: Date.now(), observedAt: 0, highSince: 0, retryAt: 0 };
    tdpVendor = 'unknown';
    lastAction = 'wait';
    hwinfoRecoveryAttempted = false;
    hwinfoDown = false;
    hwinfoErr = false;
    const current = async () => isCurrent() && await owner.current() && isCurrent();
    if (!await current()) return;
    await applyCtl(undefined, power, owner, runId);
    if (!await current()) return;
    await reactivateFloatPolicyAfterWrite(power, current);
    if (!await current()) return;
    lastControlPush = null; lastControlObservation = null;
    timer = setInterval(() => {
      // Legacy/no-push fallback only. Healthy notifications do not cause an
      // additional IPC read or any extra sampling/power/capability work.
      const now = Date.now();
      const pushAt = currentControlObservationTime(lastControlPush);
      if (!pushAt || now < pushAt || now - pushAt >= 2000) void tick().catch(() => {});
    }, 1000);
    stopControlSnapshots = subscribeMonitorControlSnapshot(view => {
      if (runId !== floatRunId || continuousOwner !== owner || owner.revoked || owner.tdpEditPaused || timer === null) return;
      void tick(view).catch(() => {});
    });
    notify();
    const init = initializeFloatPeripherals(owner, target, power, rtss, isCurrent, ownsRun);
    peripheralInit = init;
    void init.finally(() => { if (peripheralInit === init) peripheralInit = null; });
  } finally {
    starting = false;
    if (stopping) {
      stopping = false;
      const unlockRtss = stoppingUnlockRtss;
      stoppingUnlockRtss = null;
      void Promise.resolve().then(() => disableFloatRuntime(unlockRtss));
    }
  }
}

function legacyContinuousBank(profile: FloatProfile, strategy: TdpFloatStrategy, tdp: number, side: ControlSide): ContinuousSideControls {
  const map = { none: 0, eco: 20, bal: 45, perf: 65, aggressive: 85 } as const;
  const bias = map[profile];
  return {
    mode: 'auto', tdp, tdpCeiling: Math.max(1, tdp),
    auto: { bias, saving: strategy === 'none' ? 'none' : strategy, coreSplit: 0, coreLow: 'bigFirst', coreHigh: 'bigFirst' },
    manual: { frequencyMHz: 4000, unlimited: false, aggressiveness: 10 + Math.round((100 - bias) * .9), turbo: true, coreMode: 'bigFirst' },
  };
}

export async function enableFloat(target: FpsTarget, profile: FloatProfile, tdpStrategy: TdpFloatStrategy = curTdpStrategy, owner: ContinuousFloatOwner | null = null): Promise<void> {
  const generation = getSettingsGeneration();
  const run = floatRunId;
  const startupCurrent = () => floatRunId === run && getSettingsGeneration() === generation;
  const power = captureFloatWritePower();
  const side = owner?.side ?? await detectPowerModeReliable() ?? 'ac';
  if (!startupCurrent()) return;
  const tdp = owner?.bank.tdp ?? await readTdp(side).catch(() => NaN);
  if (!startupCurrent()) return;
  if (target > 0 && (!Number.isFinite(tdp) || tdp < floatTdpMinimum() || tdp > getTdpHardwareMaximum())) {
    if (continuousOwner) { continuousOwner.tdpSafetyReason = '启动目标无效，保留原TDP并等待有效数据'; notify(); }
    return;
  }
  const bank = owner?.bank ?? legacyContinuousBank(profile, tdpStrategy, tdp, side);
  const legacyOwner: ContinuousFloatOwner = owner ?? {
    bank, safeTdp: tdp, side, targetPid: 0, current: async () => true, applyCore: async () => {},
    state: { watts: tdp, frequencyMHz: 0, aggressiveness: 100, stable: 0, lastDown: Date.now(), recoverUntil: 0 },
  };
  await startFloatRuntime(target, legacyOwner, tdpStrategy, true, power);
}

// 关闭：停止 CPU 浮动控制；外围浮动资源保持不动，CPU 参数交给 CPU 挡位基线。
// ⚠️ 严禁在此处把 curTarget/curProfile 归零或 writeConfig({target:0})——
// 帧数目标 + 调度档位 是用户「偏好选择」，必须跨开关/跨电源态持久记忆在 autofloat.json。
// 归零会导致拔插电源 / 切到「从不」时把记住的 45/aggressive 洗成 0，下次启用回退 60（用户实测"没记忆"）。
export async function disableFloat(options: { unlockRtss?: boolean } = {}): Promise<void> {
  if (!options.unlockRtss) cancelPendingRtssSync();
  await disableFloatRuntime(options.unlockRtss ? beginRtssSync() : null);
}

async function disableFloatRuntime(unlockRtss: FloatRtssWrite | null): Promise<void> {
  continuousOwner = null;
  const closingRun = ++floatRunId; // Invalidate initialization and in-flight observations before any await.
  stopControlSnapshots?.(); stopControlSnapshots = null;
  pendingControlSnapshot = null; lastControlPush = null; lastControlObservation = null;
  // enableFloat 正在初始化（starting=true、timer 尚未创建）：标记 stopping，
  // 等 enableFloat 完成后自动执行关闭，避免在此刻强行停止导致守护/daemon/RTSS 状态交叉。
  if (starting) {
    stopping = true;
    stoppingUnlockRtss = unlockRtss;
    await ctlApplyQueue.catch(() => {});
    if (tickWork) await tickWork.catch(() => {});
    return;
  }
  ctlApplyPending = null;
  // 等正在执行的旧 CPU 写入结束，避免取消后旧浮动命令晚到，覆盖随后
  // 由 CPU 挡位提交的新值。
  await ctlApplyQueue.catch(() => {});
  // A TDP/core request issued by the old tick must settle before switching Windows plans.
  if (tickWork) await tickWork.catch(() => {});
  // 结束监控；若外围初始化正准备启动监控，先等待它完成再停止，避免竞态重启。
  const pendingMonitorStart = monitorStartInFlight;
  if (pendingMonitorStart) await pendingMonitorStart.catch(() => {});
  await stopMonitor().catch(() => {});
  if (timer !== null) { clearInterval(timer); timer = null; }
  // 结束所有浮动控制：取消尚未执行的 RTSS 尾随更新并移除活动标志。
  // 不恢复 RTSS/TDP/CPU 快照，不重制任何当前参数；TDP daemon 保持常驻。
  await syncRtssLimit(0, unlockRtss);
  if (closingRun !== floatRunId) return; // An RTSS reply can arrive after the next float run starts.
  // 注意：curTarget / curProfile 保持不变，不再写 config（选择未变，也不能洗掉记忆）
  lastAction = 'idle';
  lastStatus = null;
  hwinfoDown = false;
  hwinfoErr = false;
  hwinfoNoExe = false;
  // 取消浮动不恢复快照，也不额外改写 CPU；TDP daemon 继续常驻但不再接收浮动控制。
  // CPU 挡位/性能组合是唯一基线；取消后由调用方已经提交的 CPU 挡位接管。
  snapshot = null;
  notify();
}

// 性能调度热切档：三项设置作为一个内存事务更新，只落盘一次；
// 返回前保证 autofloat.json 已提交，避免页面报告成功时监控仍读到旧档位。
export async function applyFloatSettings(
  target: FpsTarget,
  profile: FloatProfile,
  strategy: TdpFloatStrategy,
): Promise<void> {
  const power = captureFloatWritePower(), owner = continuousOwner, run = floatRunId;
  const rtss = beginRtssSync(power), requested = clampFpsTarget(target);
  curTarget = requested;
  curProfile = profile;
  curTdpStrategy = safeTdpStrategy(strategy);
  await writeConfig();
  // CPU 档位/浮动策略仅在循环运行时即时生效（需 timer），RTSS 锁帧写盘后立即排程重载；
  // 将 scheduleRtssSync 放到 if 之外，确保页面保存/重启恢复后 FPS 也能真正写进 RTSS。
  if (timer !== null || starting) {
    if (profile === 'none') {
      // 无浮动只停止 CPU 浮动控制，不恢复快照、不额外写 CPU。
      // CPU 挡位由性能调度入口负责提交。
    } else if (timer !== null) {
      await applyCtl(undefined, power, owner, run);
    }
  }
  scheduleRtssSync(requested, rtss);
  notify();
}

// 切换档位：立即钳到新范围
export async function setFloatProfile(profile: FloatProfile): Promise<void> {
  const power = captureFloatWritePower(), owner = continuousOwner, run = floatRunId;
  curProfile = profile;
  await writeConfig();
  if (timer !== null || starting) {
    if (profile === 'none') {
      // 无压制：只取消浮动控制；CPU 挡位写入由调度入口负责。
    } else {
      if (timer !== null) await applyCtl(undefined, power, owner, run).catch(() => {});
    }
  }
  notify();
}

// 已运行时增量切换目标：UI/内存立即更新，RTSS 采用尾随防抖，避免连续切档反复重载。
export function isContinuousFloat(): boolean { return continuousOwner !== null; }
export async function setFloatTarget(target: FpsTarget, intent: 'preference' | 'runtime' = 'preference'): Promise<void> {
  // A closing run can still report enabled while waiting for its last tick.
  if (intent === 'runtime' && (!continuousOwner || continuousOwner.revoked || continuousOwner.current.isCurrent?.() === false)) return;
  if (continuousOwner) {
    curTarget = clampFpsTarget(target);
    continuousOwner.guardWindow = undefined;
    continuousOwner.state.stable = 0;
    continuousOwner.state.recoverUntil = Date.now() + 4000;
    if (curTarget <= 0) { continuousOwner.state.trial = null; }
    notify(); return;
  }
  const rtss = beginRtssSync(), requested = clampFpsTarget(target);
  curTarget = requested;
  await writeConfig();
  if (requested <= 0 && curTarget === requested) {
    if (timer !== null || starting) await disableFloatRuntime(rtss);
    else await syncRtssLimit(0, rtss);
  } else if (timer !== null) {
    scheduleRtssSync(requested, rtss);
  }
  notify();
}

export async function setTdpFloatStrategy(strategy: TdpFloatStrategy): Promise<void> {
  curTdpStrategy = safeTdpStrategy(strategy);
  await writeConfig();
  notify();
}

// 用户 TDP 修改统一由 performanceSchedule 的编辑事务更新缓存与实际写入。

// 手柄后台（Start+左/右）在浮动运行时：以 ±5 帧步进调节帧数目标（30–90 连续，与 UI 滑块一致），
// 并立即把 RTSS 锁帧应用到新目标；不再是循环固定档位。
export async function adjustFloatTarget(dir: 1 | -1): Promise<number> {
  if (timer === null) return 0;
  const base = curTarget >= FPS_TARGET_MIN && curTarget <= FPS_TARGET_MAX ? curTarget : 60;
  let next = Math.round((base + dir * FPS_TARGET_STEP) / FPS_TARGET_STEP) * FPS_TARGET_STEP;
  next = Math.max(FPS_TARGET_MIN, Math.min(FPS_TARGET_MAX, next));
  if (next === curTarget) return curTarget;
  const rtss = beginRtssSync();
  curTarget = next;
  await writeConfig();
  notify();
  scheduleRtssSync(next, rtss);
  return next;
}

// 恢复上次记忆的 帧数目标 + 调度档位（仅载入选择，不自动拉守护）；
// 只供旧配置迁移读取；正式接管由 performanceSchedule 的连续 bank 决定。
export async function loadFloatConfig(): Promise<{ target: FpsTarget; profile: FloatProfile; tdpStrategy: TdpFloatStrategy }> {
  const c = await readConfig();
  curTarget = c.target;
  curProfile = c.profile;
  curTdpStrategy = c.tdpStrategy;
  return c;
}
