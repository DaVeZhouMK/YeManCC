import type { FrameRatePair, FrameRateSetting } from './frameRateModel';
/** Shared continuous controls. Legacy named tiers are migration inputs only. */
export type ControlSide = 'ac' | 'dc';
export type ControlMode = 'auto' | 'manual';
export type ManualPowerScheme = 'yeman' | 'besteff' | 'bal' | 'bestperf';
export const CONTROL_POWER_SCHEMES = [{ value: 'yeman', label: '野蛮' }, { value: 'besteff', label: '节能' }, { value: 'bal', label: '平滑' }, { value: 'bestperf', label: '高性能' }] as const;
export type ControlCoreMode = 'bigFirst' | 'bigOnly' | 'littleFirst' | 'littleOnly';
/** ON releases YMCC's per-game restriction; it never enables SMT in firmware. */
export function normalizeHyperThreadMode(value: unknown): 'default' | 'off' {
  return value === 'off' ? 'off' : 'default';
}
export type SavingLevel = 'none' | 'small' | 'medium' | 'large' | 'aggressive';
export interface ContinuousSideControls {
  mode: ControlMode;
  tdp: number;
  /** Repaired display data is not a valid hardware target until explicitly corrected. */
  tdpValid?: false;
  cpuValid?: false;
  tdpCeiling: number;
  auto: { bias: number; saving: SavingLevel; floatProtection?: boolean; coreSplit: number; coreLow: ControlCoreMode; coreHigh: ControlCoreMode };
  manual: { frequencyMHz: number; unlimited: boolean; aggressiveness: number; turbo: boolean; coreMode: ControlCoreMode };
}
export type ControlPowerSchemes = Record<ControlSide, ManualPowerScheme>;
export function normalizeControlPowerSchemes(value: unknown): ControlPowerSchemes {
  const raw = value && typeof value === 'object' ? value as Partial<ControlPowerSchemes> : {};
  const pick = (side: ControlSide): ManualPowerScheme => CONTROL_POWER_SCHEMES.some(option => option.value === raw[side]) ? raw[side]! : 'yeman';
  return { ac: pick('ac'), dc: pick('dc') };
}
/** Same intent key for the sole writer's completion and its resident observer. */
export function performanceConsumptionSignature(owner: unknown[], identity: string, side: ControlSide,
  frameDemand: number | boolean, bank: unknown, powerScheme: ManualPowerScheme): string {
  return JSON.stringify([owner, identity, side, frameDemand, bank, powerScheme], (key, value) => key === 'fpsTarget' ? undefined : value);
}
export interface ContinuousControls { version: 1; ac: ContinuousSideControls; dc: ContinuousSideControls }
export type ContinuousSidePatch = Partial<Omit<ContinuousSideControls, 'auto' | 'manual'>> & {
  auto?: Partial<ContinuousSideControls['auto']>;
  manual?: Partial<ContinuousSideControls['manual']>;
  powerScheme?: ManualPowerScheme;
  hyperThreadMode?: 'default' | 'on' | 'off';
  frameRate?: FrameRateSetting;
};
export interface ContinuousPerformanceIdentity {
  scope: 'global' | 'dedicated'; followEffective?: boolean; side: ControlSide | null; actualSide?: ControlSide | null; exe: string; pid: number;
  processCreated: string; generation: number; revision: string;
}
export interface ContinuousPerformanceSnapshot {
  /** Global remembered choice for the edited power side; never EXE-owned. */
  powerScheme: ManualPowerScheme;
  /** Present only for a frame-rate edit; SDK dispatch receipt, not measured FPS. */
  frameRateApplied?: boolean;
  frameRateSaved?: boolean;
  /** Failure from this invocation's RTSS dispatch, independent of the settings write. */
  frameRateDispatchError?: string;
  /** Receipt from this invocation of the original TDP writer; never inferred from saved watts. */
  tdpWriteReceipt?: { requested: number; accepted: number | null; ok: boolean; proof: 'write-ack' | 'unconfirmed'; noWriteReason?: string };
  gameName?: string;
  frameRates: FrameRatePair;
  identity: ContinuousPerformanceIdentity; actualSide?: ControlSide | null; coreGroups?: { label: string; physical: number; logical: number }[]; controls: ContinuousControls; side: ControlSide | null;
  bank: ContinuousSideControls | null; hardwareMinimum: number; hardwareMaximum: number;
  hybrid: boolean; smtAvailable: boolean; hyperThreadMode: 'default' | 'on' | 'off'; configured: boolean;
}
/** Display only existing intent/receipts; never turn saved numbers into hardware proof. */
export function continuousPerformanceSaveNotice(snapshot: Pick<ContinuousPerformanceSnapshot, 'tdpWriteReceipt' | 'frameRateApplied' | 'frameRateSaved' | 'frameRateDispatchError'>, mergedTdp = false): string {
  const receipt = snapshot.tdpWriteReceipt;
  const parts = [receipt || snapshot.frameRateSaved !== false ? '设置已保存' : '帧率设置未变'];
  if (receipt) {
    const accepted = receipt.accepted;
    if (receipt.ok && receipt.proof === 'write-ack' && typeof accepted === 'number' && Number.isFinite(accepted) && accepted >= 2 && accepted <= receipt.requested) {
      if (!mergedTdp) parts.push(`本次 TDP 写入回执 ${accepted} W`);
    } else parts.push(!receipt.ok && receipt.noWriteReason ? receipt.noWriteReason : '本次 TDP 写入未确认');
    if (snapshot.frameRateSaved === false) parts.push('帧率设置未变');
  }
  if (snapshot.frameRateApplied === true) parts.push('已向 RTSS 下发帧率');
  else if (snapshot.frameRateDispatchError !== undefined) parts.push(`RTSS 下发失败：${snapshot.frameRateDispatchError}`);
  else if (snapshot.frameRateApplied === false) parts.push('当前 RTSS 帧率下发未确认');
  return parts.join('；');
}
export function continuousPerformanceDataNotice(snapshot: Pick<ContinuousPerformanceSnapshot, 'configured' | 'side' | 'actualSide' | 'bank'>,
  runtime: { mode: string | null; watts: number | null } | null, mergedTdp = false): string {
  if (!snapshot.configured) return 'TDP 尚未配置，当前显示参考参数';
  const bank = snapshot.bank;
  if (!bank) return '正在确认性能配置';
  const parts: string[] = [];
  if (bank.tdpValid === false) parts.push(`TDP 源数据异常，按界面目标 ${bank.tdp} W 慢速校对；自动浮动暂停`);
  else if (!mergedTdp) {
    parts.push(`TDP 目标 ${bank.tdp} W`);
    if (snapshot.actualSide && snapshot.side !== snapshot.actualSide) parts.push(`当前供电为 ${snapshot.actualSide.toUpperCase()}，此侧参数仅保存`);
    else if (snapshot.side && runtime?.mode === snapshot.side && typeof runtime.watts === 'number' && Number.isFinite(runtime.watts) && runtime.watts >= 2)
      parts.push(`当前写入回执 ${runtime.watts} W`);
    else parts.push('当前写入未确认');
  }
  if (bank.cpuValid === false) parts.push(bank.mode === 'auto' ? 'CPU 参数未确认，保留原设置；自动浮动暂停' : 'CPU 参数未确认，保留原设置');
  return parts.join('；');
}
export const CONTROL_CORE_OPTIONS = [
  { value: 'bigFirst', label: '大核为主' }, { value: 'bigOnly', label: '仅大核' },
  { value: 'littleFirst', label: '小核为主' }, { value: 'littleOnly', label: '仅小核' },
] as const;
export const SAVING_LEVELS = ['none', 'small', 'medium', 'large', 'aggressive'] as const;
export const SAVING_RULES = {
  none: { label: '无浮动', ratio: 0, intervalMs: 0, stepPct: 0, depth: 0, minState: 100 },
  small: { label: '小幅', ratio: .2, intervalMs: 8000, stepPct: .03, depth: 1, minState: 30 },
  medium: { label: '中幅', ratio: .3, intervalMs: 5000, stepPct: .05, depth: 2, minState: 20 },
  large: { label: '大幅', ratio: .4, intervalMs: 3000, stepPct: .08, depth: 3, minState: 10 },
  aggressive: { label: '激进', ratio: .5, intervalMs: 2000, stepPct: .12, depth: 4, minState: 0 },
} as const;
export const APPLICATION_TDP_MAX = 150;
const cores = CONTROL_CORE_OPTIONS.map(o => o.value) as readonly string[];
const finite = (v: unknown, fallback: number) => typeof v === 'number' && Number.isFinite(v) ? v : fallback;
const snap = (v: unknown, fallback: number, lo: number, hi: number, step = 1) => Math.max(lo, Math.min(hi, Math.round(finite(v, fallback) / step) * step));
const record = (v: unknown): Record<string, any> => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, any> : {};
export type PerformanceTemplate = 'portable' | 'desktop';
/** Exists only during invalid data; consumers reuse their original scheduler. */
export interface InvalidTdpRecovery { nextCheck: number; nextWrite: number; failures: number }
export function beginInvalidTdpRecovery(now: number): InvalidTdpRecovery {
  return { nextCheck: now + 6000, nextWrite: now + 6000, failures: 0 };
}
export function finishInvalidTdpRecovery(state: InvalidTdpRecovery, now: number, accepted: boolean): void {
  if (accepted) {
    state.failures = 0; state.nextCheck = now + 60000; state.nextWrite = now + 120000;
  } else {
    const delay = state.failures === 0 ? 30000 : state.failures === 1 ? 60000 : 120000;
    state.failures = Math.min(2, state.failures + 1); state.nextCheck = state.nextWrite = now + delay;
  }
}
// Missing preferences predate the switch. Persist both booleans so an
// explicit OFF survives reload, unrelated edits and AC/DC changes.
export function cpuProtectionPreference(auto: { floatProtection?: unknown }): boolean {
  return !Object.prototype.hasOwnProperty.call(auto, 'floatProtection') || auto.floatProtection === true;
}
export function defaultContinuousBank(side: ControlSide, template: PerformanceTemplate = 'portable', initialTdpWatts?: number): ContinuousSideControls {
  const watts = initialTdpWatts === 16 ? 16 : side === 'dc' ? 30 : template === 'desktop' ? 120 : 55;
  return { mode: 'auto', tdp: watts, tdpCeiling: watts,
    auto: { bias: side === 'dc' ? 50 : template === 'desktop' ? 0 : 25, saving: side === 'dc' ? 'large' : 'medium', floatProtection: true, coreSplit: 15, coreLow: 'littleOnly', coreHigh: 'bigFirst' },
    manual: { frequencyMHz: 4000, unlimited: false, aggressiveness: 60, turbo: true, coreMode: 'bigFirst' } };
}
export function normalizeContinuousBank(value: unknown, side: ControlSide, fallback = defaultContinuousBank(side)): ContinuousSideControls {
  const r = record(value), a = record(r.auto), m = record(r.manual);
  const ceilingValid = r.tdpCeiling === undefined || typeof r.tdpCeiling === 'number' && Number.isFinite(r.tdpCeiling) && r.tdpCeiling >= 2;
  const targetValid = value === undefined || typeof r.tdp === 'number' && Number.isFinite(r.tdp) && r.tdp >= 2;
  const invalid = r.tdpValid === false || !targetValid || !ceilingValid;
  const mode = r.mode === 'auto' || r.mode === 'manual' ? r.mode : fallback.mode;
  const validCpu = value === undefined || (mode === 'auto'
    ? typeof a.bias === 'number' && Number.isFinite(a.bias) && a.bias >= 0 && a.bias <= 100
    : (m.unlimited === true || typeof m.frequencyMHz === 'number' && Number.isFinite(m.frequencyMHz) && m.frequencyMHz >= 800 && m.frequencyMHz <= 7200));
  const ceiling = snap(ceilingValid ? r.tdpCeiling : undefined, fallback.tdpCeiling, 2, APPLICATION_TDP_MAX);
  return { ...(invalid ? { tdpValid: false as const } : {}), ...(!validCpu || r.cpuValid === false ? { cpuValid: false as const } : {}), mode,
    tdp: snap(targetValid ? r.tdp : undefined, fallback.tdp, 2, ceiling), tdpCeiling: ceiling,
    auto: { bias: Math.max(0, Math.min(100, Math.ceil(finite(a.bias, fallback.auto.bias) / 5) * 5)),
      saving: SAVING_LEVELS.includes(a.saving) ? a.saving : fallback.auto.saving,
      floatProtection: cpuProtectionPreference(a),
      coreSplit: snap(a.coreSplit, fallback.auto.coreSplit, 0, ceiling),
      coreLow: cores.includes(a.coreLow) ? a.coreLow : fallback.auto.coreLow,
      coreHigh: cores.includes(a.coreHigh) ? a.coreHigh : fallback.auto.coreHigh },
    manual: { frequencyMHz: Math.max(800, Math.min(7200, Math.floor(finite(m.frequencyMHz, fallback.manual.frequencyMHz) / 100) * 100)),
      unlimited: typeof m.unlimited === 'boolean' ? m.unlimited : fallback.manual.unlimited,
      aggressiveness: snap(m.aggressiveness, fallback.manual.aggressiveness, 0, 100),
      turbo: typeof m.turbo === 'boolean' ? m.turbo : fallback.manual.turbo,
      coreMode: cores.includes(m.coreMode) ? m.coreMode : fallback.manual.coreMode } };
}
export function normalizeContinuousControls(value: unknown, fallback?: ContinuousControls): ContinuousControls {
  const r = record(value), supplied = Object.keys(r).length > 0;
  return { version: 1, ac: normalizeContinuousBank(r.ac ?? (supplied ? {} : undefined), 'ac', fallback?.ac), dc: normalizeContinuousBank(r.dc ?? (supplied ? {} : undefined), 'dc', fallback?.dc) };
}
/** A patch cannot change the inactive side, game identity, or unrelated settings. */
export function patchContinuousBank(bank: ContinuousSideControls, patch: ContinuousSidePatch, side: ControlSide, powerScheme: ManualPowerScheme = 'yeman'): ContinuousSideControls {
  const r = record(patch);
  const allowed = ['mode', 'tdp', 'tdpCeiling', 'auto', 'manual', 'hyperThreadMode', 'frameRate', 'powerScheme'];
  if (Object.keys(r).some(k => !allowed.includes(k))) throw new Error('不支持的性能参数');
  for (const [obj, keys] of [[r, ['tdp', 'tdpCeiling']], [record(r.auto), ['bias', 'coreSplit']], [record(r.manual), ['frequencyMHz', 'aggressiveness']]] as const) {
    for (const key of keys) if (key in obj && (typeof obj[key] !== 'number' || !Number.isFinite(obj[key]))) throw new Error('性能参数必须为有效数值');
  }
  for (const key of ['tdp', 'tdpCeiling']) if (key in r && r[key] < 2) throw new Error('TDP 参数不能低于 2W；错误值不会钳成最低瓦数');
  if (r.manual?.frequencyMHz !== undefined && (!Number.isInteger(r.manual.frequencyMHz) || r.manual.frequencyMHz < 800 || r.manual.frequencyMHz > 7200 || r.manual.frequencyMHz % 100 !== 0))
    throw new Error('CPU 频率必须为 800–7200 MHz 的 100 MHz 档位');
  if (r.auto?.bias !== undefined && (r.auto.bias < 0 || r.auto.bias > 100 || r.auto.bias % 5 !== 0)) throw new Error('CPU 倾向必须为 0–100 的 5% 档位');
  for (const key of ['turbo', 'unlimited']) if (r.manual?.[key] !== undefined && typeof r.manual[key] !== 'boolean') throw new Error('无效的 CPU 开关');
  if (r.frameRate && (!Number.isInteger(r.frameRate.fps) || (r.frameRate.fps !== 0 && (r.frameRate.fps < 15 || r.frameRate.fps > 300)))) throw new Error('帧率目标应为关闭锁帧或15–300 FPS');
  if (r.mode !== undefined && !['auto', 'manual'].includes(r.mode)) throw new Error('无效的调度模式');
  if (r.powerScheme !== undefined && !CONTROL_POWER_SCHEMES.some(option => option.value === r.powerScheme)) throw new Error('无效的电源方案');
  const mode = r.mode ?? bank.mode, scheme = r.powerScheme ?? powerScheme;
  if (mode === 'manual' && scheme !== 'yeman' && (r.auto !== undefined || Object.keys(record(r.manual)).length > 0))
    throw new Error('此电源方案由 Windows 管理 CPU，仅可调节 TDP 和帧率');
  if ('floatProtection' in record(r.auto) && (mode !== 'auto' || typeof r.auto.floatProtection !== 'boolean'))
    throw new Error('无效的浮动保护设置');
  if (r.auto?.saving !== undefined && !SAVING_LEVELS.includes(r.auto.saving)) throw new Error('无效的浮动策略');
  for (const v of [r.auto?.coreLow, r.auto?.coreHigh, r.manual?.coreMode]) if (v !== undefined && !cores.includes(v)) throw new Error('无效的核心方案');
  // The ceiling dropdown is an explicit wattage choice, just like the slider.
  // An invalid bank only contains a display fallback: use the selected ceiling
  // as its new target rather than keeping that fallback or its invalid latch.
  // For a valid bank, changing the ceiling still preserves a lower target.
  const repairTarget = !('tdp' in r) && 'tdpCeiling' in r && bank.tdpValid === false;
  return normalizeContinuousBank({ ...bank, ...r, ...(repairTarget ? { tdp: r.tdpCeiling } : {}),
    ...('tdp' in r || 'tdpCeiling' in r ? { tdpValid: undefined } : {}),
    ...(r.mode !== undefined || r.auto?.bias !== undefined || r.manual?.frequencyMHz !== undefined || r.manual?.unlimited !== undefined ? { cpuValid: undefined } : {}),
    auto: { ...bank.auto, ...r.auto }, manual: { ...bank.manual, ...r.manual } }, side, bank);
}
/** The user's bias directly sets the CPU policy, including with no FPS/GPU data or floating disabled. */
export function automaticCpuControls(bank: ContinuousSideControls) {
  return cpuAtBias(bank, bank.auto.bias);
}
function cpuAtBias(bank: ContinuousSideControls, bias: number) {
  const release = (100 - bias) / 100, rule = SAVING_RULES[bank.auto.saving];
  // Preserve the established slider mapping; 0 explicitly means no frequency cap.
  const max = Math.max(1200, Math.round((.8 + 4.2 * release) * 10) * 100);
  const base = Math.max(1200, Math.round((.8 + 2.7 * release) * 10) * 100);
  return { minMHz: Math.max(1200, Math.round((max - (max - base) * rule.depth / 3) / 100) * 100),
    maxMHz: bias === 0 ? 0 : max, aggressiveness: Math.round(10 + 90 * release),
    minState: rule.minState, turbo: bias < 70 && (bias === 0 || max > 2000),
    targetTdp: Math.max(1, Math.floor(bank.tdp * (1 - rule.ratio))) };
}
// Only after the existing guard admits a finite lift. Reuse the slider's
// nearest finite 5% position without editing the saved bias or turbo choice.
// The configured saving minimum is a floor, never reduced by protection.
export function guardedCpuResponse(bank: ContinuousSideControls, limitMHz: number, guard?: FloatCpuProtection) {
  const base = automaticCpuControls(bank);
  if (!guardAllowed(bank) || !base.maxMHz || !Number.isFinite(limitMHz) ||
      limitMHz <= base.maxMHz || limitMHz > guardFrequency(base.maxMHz, 3)) return base;
  const bias = Math.min(bank.auto.bias, Math.max(5, 5 * Math.round((5000 - limitMHz) / 210)));
  const slider = cpuAtBias(bank, bias);
  // Do not force idle cores to keep the desktop floor on a small shared
  // budget. This caps only the extra minimum, never a user/saving minimum.
  const watts = guard?.apuWatts;
  const extra = guard && watts !== undefined && watts <= 25
    ? (watts <= 15 ? [0, 10, 15, 20] : [0, 15, 25, 30])[guard.level] : 100;
  // Missing frames are not proof of a CPU bottleneck. For the middle
  // bands grant at most ten extra points, still subject to the shared cap.
  const floorMin = guard?.floor && guardFloorRule(base.maxMHz)?.needsGpu ? base.minState + 10 : 100;
  return { ...base, maxMHz: limitMHz, aggressiveness: slider.aggressiveness,
    minState: Math.max(slider.minState, Math.min(extra, floorMin, 100 - bias)) };
}
export function manualCpuMinimum(bank: ContinuousSideControls): number {
  return bank.manual.unlimited ? 100 : Math.min(100, Math.max(0, Math.round(bank.manual.frequencyMHz / 50)));
}
export function continuousCoreAt(bank: ContinuousSideControls, watts: number): ControlCoreMode {
  return bank.mode === 'manual' ? bank.manual.coreMode : watts <= bank.auto.coreSplit ? bank.auto.coreLow : bank.auto.coreHigh;
}
export const toPowerCoreMode = (core: ControlCoreMode): 'big' | 'only-big' | 'small' | 'only-small' => ({ bigFirst: 'big', bigOnly: 'only-big', littleFirst: 'small', littleOnly: 'only-small' } as const)[core];
export type ContinuousFloatAction = 'hold' | 'observe' | 'probe-cpu' | 'probe-tdp' | 'probe-both' | 'restore-cpu' | 'restore-tdp' | 'rollback' | 'ceiling' | 'protect-cpu' | 'protect-return';
interface FloatTrial {
  at: number; axis: 'cpu' | 'tdp' | 'both'; watts: number; frequencyMHz: number; aggressiveness: number;
  fps: number; low: number | null; needsGain: boolean;
}
export interface ContinuousFloatState {
  pressureAt?: number; protection?: FloatCpuProtection; protectionBlockedUntil?: number;
  returnReason?: 'recovered' | 'cpu-low' | 'gpu-busy' | 'gpu-timeout' | 'signal-gap' | 'apu-limit' | 'safety';
  watts: number; frequencyMHz: number; aggressiveness: number; stable: number; lastDown: number; recoverUntil: number;
  observedAt?: number; gpuObservedAt?: number; gpuBusy?: boolean; trial?: FloatTrial | null;
  savingBackoff?: boolean;
  probeMHz?: number; cpuBlockedUntil?: number; tdpBlockedUntil?: number; attempts?: number; action?: ContinuousFloatAction;
}
export interface ContinuousFloatSample {
  gameSignal?: 'native' | 'gap' | 'other' | 'foreign';
  floorReady?: boolean;
  integratedGpu?: boolean; // Selected adapter class only; absent means unknown.
  gpuName?: string; // Existing selected-adapter label, not a new sensor read.
  cpuOnly?: boolean; peakCpu?: number | null; coreObservedAt?: number; throttled?: boolean;
  now: number; fps: number | null; low: number | null; target: number; minimum: number;
  cpuBusy: number | null; gpuBusy?: number | null; observedAt?: number; gpuObservedAt?: number;
  lowObservedAt?: number; cpuClockMHz?: number | null; losslessActive?: boolean;
}
const percent = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;
// A renewable exception to the automatic CPU preference. Never a
// saved ceiling, a turbo override, an unlimited request, or a second writer.
export interface FloatCpuProtection {
  apuWatts?: number; gpuPressure?: boolean;
  floor?: boolean; lastCpuAt: number; reviewedAt?: number; returning?: boolean;
  highSince?: number; lowSince?: number; gapSince?: number;
  recoveredAt?: number; floorGpuAt?: number; floorGpuName?: string;
  cpuOnly?: boolean; baseMHz: number; target: number; level: number; startedAt: number; changedAt: number; triggerUntil: number;
}
const GUARD_STEP_MS = 5000;
export const GUARD_CPU_TIMEOUT_MS = 5000;
// Only missing-frame floors use these bands. A proven deficit and daily CPU
// pressure keep the original three-step slider response.
const LOW_FLOOR = { hot: 75, maxLevel: 2, stepMHz: 500, needsGpu: false } as const;
const MID_FLOOR = { hot: 80, maxLevel: 1, stepMHz: 500, needsGpu: true } as const;
const UPPER_FLOOR = { ...MID_FLOOR, stepMHz: 300 } as const;
export function guardFloorRule(baseMHz: number) {
  if (!(baseMHz > 0 && baseMHz <= 3500)) return undefined;
  return baseMHz <= 2200 ? LOW_FLOOR : baseMHz <= 3000 ? MID_FLOOR : UPPER_FLOOR;
}
function freshGuardGpu(sample: ContinuousFloatSample): boolean {
  const at = sample.gpuObservedAt;
  return percent(sample.gpuBusy) && at !== undefined && at > 0 && at <= sample.now && sample.now - at < 2000;
}
export function midFloorRoom(sample: ContinuousFloatSample): boolean {
  return sample.gameSignal === 'gap' && !!sample.gpuName && freshGuardGpu(sample) && sample.gpuBusy! < 75;
}
const GUARD_MAX_MS = 25000;
const GUARD_COOLDOWN_MS = 5000;
function guardFrequency(base: number, level: number): number {
  // Three equal 100-MHz-aligned steps; near the top of the slider shrink
  // the excursion rather than going outside the finite automatic range.
  const step = Math.min(500, Math.floor((5000 - base) / 300) * 100);
  return base + Math.max(0, step) * level;
}
export function floatProtectionHeadroom(bank: ContinuousSideControls): number {
  const base = automaticCpuControls(bank).maxMHz;
  return base > 0 ? guardFrequency(base, 3) - base : 0;
}
export function floatProtectionAvailable(bank: ContinuousSideControls): boolean {
  return floatProtectionHeadroom(bank) > 0;
}
function guardAllowed(bank: ContinuousSideControls): boolean {
  return bank.mode === 'auto' && bank.auto.floatProtection === true &&
    bank.cpuValid !== false && bank.tdpValid !== false;
}
// Reuse the current policy's acknowledged wattage, not an instantaneous
// sensor reading. A lost GPU packet is not evidence of spare GPU capacity.
function sharedGuardLimit(guard: FloatCpuProtection, sample: ContinuousFloatSample, watts: number): number {
  if (sample.integratedGpu === true || guard.apuWatts !== undefined) guard.apuWatts = watts;
  if (guard.apuWatts === undefined) return 3;
  const at = sample.gpuObservedAt;
  if (sample.integratedGpu !== true || !percent(sample.gpuBusy) || !at || at <= 0 ||
      at > sample.now || sample.now - at >= 2000) return 1;
  if (sample.gpuBusy >= 80) guard.gpuPressure = true;
  else if (sample.gpuBusy < 75) guard.gpuPressure = false;
  return guard.gpuPressure ? (guard.apuWatts <= 15 ? 1 : 2) : 3;
}
// A deficit can undo a savings trial before the CPU write. The hardware
// receipt may be lower than requested. Only tighten that pending exception.
export function constrainPendingApuGuard(bank: ContinuousSideControls, next: ContinuousFloatState) {
  const guard = next.protection;
  if (!guard || guard.apuWatts === undefined || next.watts >= guard.apuWatts) return;
  guard.apuWatts = next.watts;
  if (guard.gpuPressure && next.watts <= 15 && guard.level > 1) {
    guard.level = 1;
    next.frequencyMHz = guardFrequency(guard.baseMHz, 1);
    next.aggressiveness = guardedCpuResponse(bank, next.frequencyMHz).aggressiveness;
  }
}
/** Recheck the precise bounded exception at dispatch, not just at decision time. */
export function floatProtectionMHz(bank: ContinuousSideControls, guard: FloatCpuProtection, now: number): number | null {
  if (!guardAllowed(bank) || !guard || !Number.isFinite(guard.target) || (guard.target < 0 || guard.target === 0 && !guard.cpuOnly) || !Number.isInteger(guard.level) || guard.level < 1 || guard.level > 3 ||
      !Number.isFinite(now) || !Number.isFinite(guard.startedAt) || !Number.isFinite(guard.changedAt) ||
      !Number.isFinite(guard.triggerUntil) || guard.triggerUntil <= guard.startedAt || guard.triggerUntil > guard.startedAt + 2000 ||
      guard.startedAt > guard.changedAt || guard.changedAt > now || (guard.reviewedAt !== undefined && (!Number.isFinite(guard.reviewedAt) ||
        guard.reviewedAt < guard.startedAt || guard.reviewedAt > now)) ||
      now - (guard.reviewedAt ?? guard.startedAt) >= GUARD_MAX_MS) return null;
  const base = automaticCpuControls(bank).maxMHz;
  if (!base || base !== guard.baseMHz || !Number.isFinite(guard.lastCpuAt) || guard.lastCpuAt <= 0 ||
      guard.lastCpuAt > now || now - guard.lastCpuAt >= GUARD_CPU_TIMEOUT_MS ||
      (guard.apuWatts !== undefined && (!Number.isFinite(guard.apuWatts) || guard.apuWatts <= 0))) return null;
  if (guard.floor) {
    const rule = guardFloorRule(base);
    if (guard.cpuOnly || !rule || guard.level > rule.maxLevel) return null;
    if (rule.needsGpu && (!guard.floorGpuName || !guard.floorGpuAt || !Number.isSafeInteger(guard.floorGpuAt) ||
        guard.floorGpuAt <= 0 || guard.floorGpuAt > now ||
        now - guard.floorGpuAt >= GUARD_STEP_MS)) return null;
    return base + rule.stepMHz * guard.level;
  }
  const mhz = guardFrequency(base, guard.level);
  return mhz > base ? mhz : null;
}
export function finishFloatProtection(bank: ContinuousSideControls, state: ContinuousFloatState,
    now: number, observedAt = state.observedAt): ContinuousFloatState {
  const cpu = automaticCpuControls(bank);
  return { ...state, observedAt, protection: undefined, trial: null, frequencyMHz: cpu.maxMHz,
    aggressiveness: cpu.aggressiveness, stable: 0, attempts: 0, recoverUntil: now + GUARD_STEP_MS,
    protectionBlockedUntil: now + GUARD_COOLDOWN_MS, action: 'protect-return' };
}
function advanceFloatProtection(bank: ContinuousSideControls, state: ContinuousFloatState, sample: ContinuousFloatSample,
    retire: boolean): ContinuousFloatState {
  const previous = state.protection!, now = sample.now;
  // Age independent Windows CPU evidence, not the receipt time of an FPS/GPU packet.
  // Never refresh a lost lease from a duplicate sample or a late wake-up.
  const stamp = sample.coreObservedAt;
  const guard = percent(sample.cpuBusy) && percent(sample.peakCpu) && stamp !== undefined &&
    stamp > previous.lastCpuAt && stamp <= now && now - stamp < 2000 && now - previous.lastCpuAt < GUARD_CPU_TIMEOUT_MS
    ? { ...previous, lastCpuAt: stamp } : previous;
  const at = sample.observedAt, fresh = (sample.cpuOnly || sample.gameSignal === 'native') && at !== undefined && at > (state.observedAt ?? 0) && at <= now && now - at < 2000;
  const observedAt = fresh ? at : state.observedAt;
  const rule = guardFloorRule(guard.baseMHz);
  const midFloor = guard.floor && rule?.needsGpu;
  const done = (returnReason: ContinuousFloatState['returnReason'] = 'safety') =>
    ({ ...finishFloatProtection(bank, state, now, observedAt), returnReason });
  if (midFloor && sample.gpuName && sample.gpuName !== guard.floorGpuName) return done('safety');
  if (midFloor && guard.floorGpuAt && now - guard.floorGpuAt >= GUARD_STEP_MS) return done('gpu-timeout');
  if (retire || (guard.apuWatts !== undefined && sample.integratedGpu === false) || sample.gameSignal === 'foreign' || guard.target !== sample.target || !!guard.cpuOnly !== !!sample.cpuOnly || sample.losslessActive || sample.throttled ||
      state.trial || floatProtectionMHz(bank, guard, now) !== state.frequencyMHz) return done();
  const measured = fresh && sample.fps !== null && sample.fps > 0 && Number.isFinite(sample.fps);
  const deficit = measured && sample.fps! < sample.target - Math.max(2, sample.target * .05);
  const interrupted = sample.gameSignal !== 'native' || deficit || !at || at > now || now - at >= 2000;
  // Even without a new CPU delta a gap or deficit breaks a pending recovery,
  // but no duplicate can vote, renew the lease or raise the cap.
  if (guard === previous || !percent(sample.peakCpu)) return { ...state, observedAt, action: 'hold',
    protection: interrupted && previous.recoveredAt !== undefined ? { ...previous, recoveredAt: undefined } : previous };
  const peak = sample.peakCpu, gpuAt = sample.gpuObservedAt;
  const saturated = percent(sample.gpuBusy) && sample.gpuBusy >= 90;
  const gpuFresh = freshGuardGpu(sample);
  const gap = guard.cpuOnly ? guard.apuWatts !== undefined && !gpuFresh :
    !measured || (deficit && !gpuFresh);
  guard.gapSince = gap ? previous.gapSince ?? now : undefined;
  const continuous = guard.lastCpuAt - previous.lastCpuAt <= 2000;
  guard.highSince = !saturated && peak >= 80
    ? (continuous ? previous.highSince : undefined) ?? guard.lastCpuAt : undefined;
  // The lift itself can lower busy%. Widen the dead band for a large
  // relative step so it does not immediately undo its own relief. This is
  // a release threshold only; neither policy cap is a measured CPU clock.
  const releaseBelow = guard.floor && rule
    ? Math.min(65, Math.floor(rule.hot * (state.frequencyMHz - rule.stepMHz) / state.frequencyMHz)) : 65;
  guard.lowSince = peak < releaseBelow ? previous.lowSince ?? (continuous ? previous.lastCpuAt : guard.lastCpuAt) : undefined;
  if (interrupted || !continuous) guard.recoveredAt = undefined;
  if (midFloor && gpuFresh && sample.gpuName === guard.floorGpuName)
    guard.floorGpuAt = Math.max(guard.floorGpuAt!, gpuAt!);
  const hold = (): ContinuousFloatState => ({ ...state, protection: guard, observedAt, returnReason: undefined, action: 'hold' });
  if (now - Math.max(guard.reviewedAt ?? guard.startedAt, guard.changedAt) < GUARD_STEP_MS) return hold();

  const full = !!guard.cpuOnly || (deficit && gpuFresh);
  const canLift = full && peak >= (guard.cpuOnly ? 85 : 75);
  const relieved = guard.lowSince !== undefined && guard.lastCpuAt - guard.lowSince >= GUARD_STEP_MS;
  const gpuBusy = saturated || (midFloor && !canLift && gpuFresh && sample.gpuBusy! >= 80);
  // A brief outage is not a downstep. It cannot mask sustained CPU relief,
  // GPU pressure or the independent CPU/GPU watchdogs above.
  if (!gpuBusy && !relieved && guard.gapSince !== undefined && now - guard.gapSince < GUARD_STEP_MS) return hold();
  if (midFloor && !gpuBusy && !relieved && !gpuFresh) return hold();
  const fallback = !guard.cpuOnly && gap && rule && (rule.needsGpu
    ? sample.gameSignal === 'gap' && (midFloor || (sample.floorReady && midFloorRoom(sample)))
    : sample.gameSignal === 'gap' || (deficit && !gpuFresh));
  const ceiling = sharedGuardLimit(guard, sample, Math.min(state.watts, bank.tdp));
  guard.reviewedAt = now;
  const healthy = !guard.cpuOnly && measured && !deficit;
  if (healthy && !gpuBusy && !relieved && ceiling >= guard.level) {
    // Don't tear down a floor (or the final step) on one lucky PM frame.
    // A normal multi-step return already supplied the previous review.
    const confirmed = guard.recoveredAt !== undefined && at! > guard.recoveredAt;
    guard.recoveredAt = at;
    if (!confirmed && (guard.floor || guard.level === 1)) return hold();
  }
  let level = guard.level;
  let returnReason: ContinuousFloatState['returnReason'];
  if (gpuBusy || relieved || (!full && !fallback)) {
    returnReason = gpuBusy ? 'gpu-busy' : relieved ? 'cpu-low' : healthy ? 'recovered' : 'signal-gap';
    level--;
  } else if (canLift) {
    level = 3;
    guard.floor = false;
    guard.floorGpuAt = undefined;
    guard.floorGpuName = undefined;
  } else if (fallback && rule) {
    if (level > rule.maxLevel) { level--; returnReason = 'signal-gap'; }
    else if (level < rule.maxLevel && guard.highSince !== undefined &&
        guard.lastCpuAt - guard.highSince >= GUARD_STEP_MS) level++;
    if (level <= rule.maxLevel) {
      guard.floor = true;
      if (rule.needsGpu && !midFloor) {
        guard.floorGpuAt = gpuAt;
        guard.floorGpuName = sample.gpuName;
        returnReason = 'signal-gap';
      }
    }
  }
  if (!level) return done(returnReason);
  // Only bound what the original guard already requested. On a rising
  // graphics load return one step per ACK, not all the way down at once.
  const bounded = Math.min(level, Math.max(ceiling, previous.level - 1));
  if (bounded < level && bounded < previous.level) returnReason = 'apu-limit';
  level = bounded;
  // At the same level a middle-band floor can have a lower cap and/or
  // minimum. Promotion to the full profile still needs fresh lift proof.
  const profileChanged = rule?.needsGpu && !!guard.floor !== !!previous.floor;
  guard.returning = level < previous.level || !!(profileChanged && guard.floor);
  if (level === previous.level && !profileChanged) return hold();
  const raising = level > previous.level || !!(profileChanged && !guard.floor);
  if (raising) {
    guard.startedAt = now;
    const proof = full && !guard.cpuOnly ? Math.min(at!, gpuAt!, guard.lastCpuAt) : guard.lastCpuAt;
    guard.triggerUntil = (guard.apuWatts !== undefined && level > 1 ? Math.min(proof, gpuAt!) : proof) + 2000;
  }
  guard.changedAt = now;
  guard.level = level;
  const frequencyMHz = floatProtectionMHz(bank, guard, now);
  if (frequencyMHz === null) return done();
  return { ...state, observedAt, frequencyMHz, protection: guard, returnReason,
    aggressiveness: guardedCpuResponse(bank, frequencyMHz, guard).aggressiveness,
    action: raising ? 'protect-cpu' : 'protect-return' };
}
/** Fresh observations and acknowledged trials. Unknown sensors never become idle. */
export function stepContinuousFloat(bank: ContinuousSideControls, state: ContinuousFloatState, sample: ContinuousFloatSample, retireTrial = false): ContinuousFloatState {
  const cpu = automaticCpuControls(bank), rule = SAVING_RULES[bank.auto.saving], now = sample.now;
  if (state.protection) return advanceFloatProtection(bank, state, sample, retireTrial);
  // A previous trial/receipt never grants a higher limit than today's selection.
  // Zero is unlimited only when the selected policy explicitly allows it.
  const boundedFrequency = (value: number) => !Number.isFinite(value) || value < 0 ? cpu.maxMHz :
    cpu.maxMHz > 0 && (value === 0 || value > cpu.maxMHz) ? cpu.maxMHz : value;
  const boundedAggression = (value: number) => !Number.isFinite(value) || value < 0 ? cpu.aggressiveness : Math.min(value, cpu.aggressiveness);
  if (boundedFrequency(state.frequencyMHz) !== state.frequencyMHz || boundedAggression(state.aggressiveness) !== state.aggressiveness ||
      state.trial && (boundedFrequency(state.trial.frequencyMHz) !== state.trial.frequencyMHz || boundedAggression(state.trial.aggressiveness) !== state.trial.aggressiveness))
    return { ...state, frequencyMHz: boundedFrequency(state.frequencyMHz), aggressiveness: boundedAggression(state.aggressiveness),
      trial: null, stable: 0, recoverUntil: now + 5000, action: 'restore-cpu' };
  // Bias affects only the internal experiment size; the user policy above stays unchanged.
  const probeLimitMHz = 100 + Math.round(bank.auto.bias / 50) * 100;
  const next: ContinuousFloatState = { ...state, action: 'hold' };
  // Outside a game (or with no FPS target), only independent Windows CPU
  // deltas can authorize a lift. Never fabricate game frames or start savings.
  if (sample.cpuOnly) {
    const at = sample.coreObservedAt, peak = sample.peakCpu;
    const hold = { ...next, stable: 0, pressureAt: undefined };
    if (!guardAllowed(bank) || retireTrial || sample.throttled || sample.losslessActive ||
        now < (state.protectionBlockedUntil ?? 0) || !percent(sample.cpuBusy) || !percent(peak) ||
        !at || at <= 0 || at > now || now - at >= 2000 || !Number.isSafeInteger(at)) return hold;
    if (at <= (state.observedAt ?? 0)) return next;
    hold.observedAt = at;
    if (peak < 85 || (percent(sample.gpuBusy) && sample.gpuBusy >= 90)) return hold;
    if (peak < 95 && (!state.pressureAt || at - state.pressureAt > 2000 || at - state.pressureAt < 500))
      return { ...hold, pressureAt: at };
    const protection: FloatCpuProtection = { cpuOnly: true, lastCpuAt: at, baseMHz: cpu.maxMHz, target: sample.target, level: 3,
      startedAt: now, changedAt: now, triggerUntil: at + 2000 };
    protection.level = sharedGuardLimit(protection, sample, Math.min(state.watts, bank.tdp));
    if (protection.apuWatts !== undefined && protection.level > 1)
      protection.triggerUntil = Math.min(at, sample.gpuObservedAt!) + 2000;
    const lifted = floatProtectionMHz(bank, protection, now);
    return lifted === null ? hold : { ...hold, protection, frequencyMHz: lifted, aggressiveness: guardedCpuResponse(bank, lifted).aggressiveness,
      trial: null, attempts: 0, action: 'protect-cpu' };
  }
  if (bank.auto.saving === 'none' && !guardAllowed(bank)) return { ...next, stable: 0 };
  const trial = state.trial, fastSavings = bank.auto.saving === 'aggressive' && !state.savingBackoff;
  const holdMs = fastSavings && !trial?.needsGain ? 2000 : 5000;
  const savingFailure = trial && bank.auto.saving === 'aggressive' && !trial.needsGain;
  const blockedMs = savingFailure ? 5000 : 30000;
  const undo = (): ContinuousFloatState => ({ ...next, watts: trial!.watts, frequencyMHz: trial!.frequencyMHz,
    aggressiveness: trial!.aggressiveness, trial: null, stable: 0, probeMHz: 100,
    savingBackoff: state.savingBackoff || !!savingFailure,
    cpuBlockedUntil: trial!.axis !== 'tdp' ? now + blockedMs : state.cpuBlockedUntil,
    tdpBlockedUntil: trial!.axis !== 'cpu' ? now + blockedMs : state.tdpBlockedUntil,
    recoverUntil: now + 5000, action: 'rollback' });
  const floor = Math.max(sample.minimum, Math.floor(bank.tdp * (1 - rule.ratio)));
  if (trial && retireTrial) return undo();
  // A transient accepted value cannot redefine the saving floor. Roll back
  // that experiment even if the FPS source disappeared after the write.
  if (trial && trial.axis !== 'cpu' && state.watts < floor) return undo();
  const validFps = sample.target > 0 && sample.fps! > 0 && Number.isFinite(sample.fps);
  const at = sample.observedAt ?? now;
  const fresh = Number.isFinite(at) && at <= now && now - at < 6000 && at > (state.observedAt ?? -1);
  const gpuKnown = percent(sample.gpuBusy), cpuKnown = percent(sample.cpuBusy);
  const bad = validFps && sample.fps! < sample.target - Math.max(2, sample.target * .05);
  const coreAt = sample.coreObservedAt, gpuAt = sample.gpuObservedAt;
  if (!retireTrial && guardAllowed(bank) && cpu.maxMHz > 0 && sample.target > 0 && !sample.losslessActive && !sample.throttled &&
      now >= (state.protectionBlockedUntil ?? 0) && cpuKnown && percent(sample.peakCpu) &&
      coreAt !== undefined && coreAt > 0 && coreAt <= now && now - coreAt < 2000 &&
      (!gpuKnown || sample.gpuBusy! < 90)) {
    const gpuFresh = freshGuardGpu(sample);
    const deficit = sample.gameSignal === 'native' && bad && fresh && now - at < 2000;
    // Low still gates savings below. It is not required for an original-frame deficit.
    const full = deficit && gpuFresh && sample.peakCpu >= 75;
    const rule = guardFloorRule(cpu.maxMHz);
    const fallback = sample.floorReady && !trial && rule && (rule.needsGpu
      ? midFloorRoom(sample) : sample.gameSignal === 'gap' || (deficit && !gpuFresh));
    if (full || fallback) {
      const protection: FloatCpuProtection = { baseMHz: cpu.maxMHz, target: sample.target, level: full ? 3 : 1,
        floor: !full, gapSince: full ? undefined : now, highSince: sample.peakCpu >= 80 ? coreAt : undefined, lastCpuAt: coreAt, startedAt: now, changedAt: now,
        floorGpuAt: !full && rule?.needsGpu ? gpuAt : undefined,
        floorGpuName: !full && rule?.needsGpu ? sample.gpuName : undefined,
        triggerUntil: (full ? Math.min(at, coreAt, gpuAt!) : rule?.needsGpu ? Math.min(coreAt, gpuAt!) : coreAt) + 2000 };
      const ceiling = sharedGuardLimit(protection, sample, Math.min(state.watts, bank.tdp));
      protection.level = Math.min(protection.level, ceiling);
      const lifted = floatProtectionMHz(bank, protection, now);
      if (lifted !== null) {
        const restored = trial ? undo() : next;
        // A floor never raises TDP or manufactures a game watermark.
        return { ...restored, observedAt: deficit ? at : state.observedAt,
          watts: full ? bank.tdp : state.watts, frequencyMHz: lifted, aggressiveness: guardedCpuResponse(bank, lifted).aggressiveness,
          protection, stable: 0, trial: null, attempts: 0, action: 'protect-cpu' };
      }
    }
  }
  if (bank.auto.saving === 'none') return { ...next, stable: 0 };
  if (!validFps || !fresh) {
    if (trial && now - trial.at >= 10000) return undo();
    return validFps ? next : { ...next, stable: 0 };
  }
  next.observedAt = at;
  if (!gpuKnown) { next.gpuBusy = false; next.gpuObservedAt = undefined; }
  else if ((sample.gpuObservedAt ?? at) !== state.gpuObservedAt) {
    next.gpuObservedAt = sample.gpuObservedAt ?? at;
    next.gpuBusy = sample.gpuBusy! >= 95 || (!!state.gpuBusy && sample.gpuBusy! >= 90);
  }
  const fps = sample.fps!, low = sample.low! > 0 && Number.isFinite(sample.low) ? sample.low : null;
  if (trial) {
    if (fps < trial.fps - Math.max(2, trial.fps * .03)) return undo();
    if (now - trial.at < holdMs) return { ...next, action: 'observe' };
    // HWiNFO Low is its own statistic, not a fabricated FPS sample/window.
    if (low === null || (sample.lowObservedAt ?? at) <= trial.at) {
      return now - trial.at >= 10000 ? undo() : { ...next, action: 'observe' };
    }
    if ((!trial.needsGain && bad) || (trial.low !== null && low < trial.low * .85) ||
        (trial.needsGain && fps < trial.fps + Math.max(1, trial.fps * .02))) return undo();
    return { ...next, trial: null, stable: fastSavings && !trial.needsGain ? 1 : 0,
      probeMHz: trial.axis !== 'tdp' ? Math.min(probeLimitMHz, (state.probeMHz ?? 100) + 100) : state.probeMHz,
      recoverUntil: fastSavings && !trial.needsGain ? now : now + 2000 };
  }
  const probe = (axis: 'cpu' | 'tdp' | 'both', values: Partial<ContinuousFloatState>, needsGain = false): ContinuousFloatState => ({ ...next, ...values,
    trial: { at: now, axis, watts: state.watts, frequencyMHz: state.frequencyMHz, aggressiveness: state.aggressiveness, fps, low, needsGain },
    stable: 0, lastDown: now, attempts: bad ? (state.attempts ?? 0) + 1 : 0,
    action: axis === 'both' ? 'probe-both' : axis === 'cpu' ? 'probe-cpu' : 'probe-tdp' });
  const probeCpu = (needsGain = false, watts?: number): ContinuousFloatState => {
    const clock = sample.cpuClockMHz;
    // A measured current CPU clock anchors an experiment, never an invented hardware maximum.
    const anchor = state.frequencyMHz > 0 ? state.frequencyMHz :
      typeof clock === 'number' && Number.isFinite(clock) && clock >= 1400 && clock <= 10000 ? Math.round(clock / 100) * 100 : 0;
    const axis = watts === undefined ? 'cpu' : 'both', values = watts === undefined ? {} : { watts };
    if (anchor > cpu.minMHz) return probe(axis, { ...values,
      frequencyMHz: Math.max(cpu.minMHz, anchor - Math.min(probeLimitMHz, state.savingBackoff ? 100 : state.probeMHz ?? 100)) }, needsGain);
    if (state.aggressiveness > 30) return probe(axis, { ...values, aggressiveness: state.aggressiveness - 5 }, needsGain);
    return watts === undefined ? next : probe('tdp', { watts });
  };
  // LS may cap the game's base rate below the output target. Do not chase
  // generated frames or authorize savings below target. Trial safety stays above.
  if (sample.losslessActive && fps < sample.target) return { ...next, stable: 0 };
  if (bad) {
    next.stable = 0;
    // Recover reduced total budget before testing a different CPU/GPU allocation.
    if (state.watts < bank.tdp) return { ...next, watts: bank.tdp, recoverUntil: now + holdMs, action: 'restore-tdp' };
    // Low FPS may recover an automatic reduction only up to the user's chosen policy.
    const constrained = (cpu.maxMHz === 0 ? state.frequencyMHz !== 0 : state.frequencyMHz > 0 && state.frequencyMHz < cpu.maxMHz) ||
      state.aggressiveness < cpu.aggressiveness;
    if (constrained && (!next.gpuBusy && (cpuKnown && sample.cpuBusy! >= 80 || !gpuKnown || !cpuKnown)))
      return { ...next, frequencyMHz: cpu.maxMHz, aggressiveness: cpu.aggressiveness, recoverUntil: now + holdMs, action: 'restore-cpu' };
    if (now < state.recoverUntil) return next;
    if (gpuKnown && next.gpuBusy && cpuKnown && sample.cpuBusy! < 75 &&
        now >= (state.cpuBlockedUntil ?? 0) && (state.attempts ?? 0) < 2) return probeCpu(true);
    if (constrained && cpuKnown && sample.cpuBusy! >= 80 && now >= (state.cpuBlockedUntil ?? 0) && (state.attempts ?? 0) < 2)
      return probe('cpu', state.frequencyMHz > 0 && (cpu.maxMHz === 0 || state.frequencyMHz < cpu.maxMHz) ?
        { frequencyMHz: cpu.maxMHz === 0 ? state.frequencyMHz + 100 : Math.min(cpu.maxMHz, state.frequencyMHz + 100) } :
        { aggressiveness: Math.min(cpu.aggressiveness, state.aggressiveness + 5) }, true);
    return { ...next, action: 'ceiling' };
  }
  next.attempts = 0;
  // Permit restoration above, but pause new savings on incomplete hardware evidence.
  if (guardAllowed(bank) && floatProtectionAvailable(bank) && (!gpuKnown || gpuAt == null || gpuAt > now || now - gpuAt >= 2000 || !percent(sample.peakCpu)))
    return { ...next, stable: 0 };
  // Missing CPU/Low and a trailing bad Low never authorize more savings.
  if (!cpuKnown || low === null || low < sample.target * .8 || sample.cpuBusy! >= 80)
    return { ...next, stable: 0 };
  next.stable = state.stable + 1;
  if (next.stable < 2 || now < state.recoverUntil || now - state.lastDown < Math.max(holdMs, rule.intervalMs)) return next;
  // Aggressive savings lower both eligible axes in one acknowledged trial.
  // A failed trial restores both and keeps this owner on smaller, slower steps.
  const tdpAvailable = state.watts > floor && now >= (state.tdpBlockedUntil ?? 0);
  const lowerTdp = Math.max(floor, state.watts - Math.max(1, Math.ceil(bank.tdp * rule.stepPct /
    (bank.auto.saving === 'aggressive' && state.savingBackoff ? 2 : 1))));
  if (bank.auto.saving === 'aggressive' && tdpAvailable) {
    if (now >= (state.cpuBlockedUntil ?? 0) && sample.cpuBusy! < 75) return probeCpu(false, lowerTdp);
    return probe('tdp', { watts: lowerTdp });
  }
  if (now >= (state.cpuBlockedUntil ?? 0) && sample.cpuBusy! < 75 && (next.gpuBusy || bank.auto.bias >= 50)) {
    const attempt = probeCpu(); if (attempt.trial) return attempt;
  }
  if (tdpAvailable) return probe('tdp', { watts: lowerTdp });
  if (now >= (state.cpuBlockedUntil ?? 0) && sample.cpuBusy! < 75) return probeCpu();
  return next;
}

export interface ContinuousCoreState { mode: ControlCoreMode; changedAt: number; pending?: ControlCoreMode; pendingAt?: number }
/** +/-2W hysteresis, 3s confirmation and 10s dwell; only called from the existing float tick. */
export function stepContinuousCore(bank: ContinuousSideControls, state: ContinuousCoreState, watts: number, now: number): ContinuousCoreState {
  if (!Number.isFinite(watts) || watts <= 0) return { ...state, pending: undefined, pendingAt: undefined };
  const low = state.mode === bank.auto.coreLow;
  const mode = low ? watts >= bank.auto.coreSplit + 2 ? bank.auto.coreHigh : state.mode :
    watts <= bank.auto.coreSplit - 2 ? bank.auto.coreLow : state.mode;
  if (mode === state.mode) return { ...state, pending: undefined, pendingAt: undefined };
  if (state.pending !== mode) return { ...state, pending: mode, pendingAt: now };
  return now - state.changedAt >= 10000 && now - (state.pendingAt ?? now) >= 3000 ? { mode, changedAt: now } : state;
}
