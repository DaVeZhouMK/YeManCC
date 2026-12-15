import { invoke, isNativeRuntime } from './ipc';
import { captureBootPreferenceWrite } from './bootModeGlobalPreferences';
import type { captureSharedPowerPublicationPermit } from './powerLifecycleState';

export type RecoveryCheck = { id: string; severity: 'warning' | 'info' | 'unknown'; detail: string };
export interface SleepRecoveryReport {
  ok: boolean;
  inspectionToken: string;
  expiresInMs: number;
  generation: number;
  healthVerified: false;
  state: { leaseCount: number; ownerPresent: boolean; markerLimit: boolean; inSuspend: boolean; gameSuspended: boolean; recoveryPending: boolean };
  games: { pid: number; created: string; identityMatches: boolean; threadsKnown: boolean; threadCount: number; suspendedThreads: number; allRunning: boolean }[];
  input: { epoch: number; alive: boolean; prepared: boolean; wanted: boolean; ready: boolean; quarantined: boolean; transportFault: boolean; faultHold: boolean; admissionRevoked: boolean; gameInput: 'unknown' };
  steam: { ok: boolean; reason?: string; runningAppIDs?: number[]; overlayEnabled?: boolean | null; controllers?: { index: number | null; type: number | null }[] | null; overviews?: { appid: number; overviewAvailable: boolean; name?: string; localDisplayStatus?: number | null }[]; gameInput?: 'unknown'; appBinding?: string };
  checks: RecoveryCheck[];
  log: { available: boolean; truncated: boolean; originalBytes?: number; copiedBytes?: number; reason?: string };
  repair: { allowed: boolean; reason: string; sleepTargets: number; inputRefresh: boolean; staleFlagReconcile: boolean };
}
export interface SleepRecoveryReceipt {
  ok: boolean; accepted: boolean; requestId?: string; gameQueued?: boolean; inputQueued?: boolean;
  flagsReconciled?: boolean; reason: string; healthVerified: false;
}
export interface SleepRecoveryFeedback {
  gameInput: 'unknown' | 'working' | 'broken';
  guide: 'unknown' | 'working' | 'broken';
  bigPicture: 'unknown' | 'continue' | 'start';
  overlay: 'unknown' | 'enabled' | 'disabled';
  note: string;
}
export function parseSleepRecoveryAppId(text: string): number | undefined {
  const clean = text.trim();
  if (!clean) return undefined;
  if (!/^\d+$/.test(clean)) throw new Error('请输入 1–4294967295 的 32 位 Steam AppID；不要填写 64 位快捷方式编号。');
  const value = Number(clean);
  if (!Number.isSafeInteger(value) || value <= 0 || value > 0xffffffff) throw new Error('AppID 超出 32 位范围。');
  return value;
}
function requireNative(): void {
  if (!isNativeRuntime) throw new Error('日志检查与恢复需要 YeManCC 原生程序，浏览器预览不会执行修复。');
}
export async function inspectSleepRecovery(appid?: number): Promise<SleepRecoveryReport> {
  requireNative();
  return invoke('sleepRecovery.inspect', { appid }, { timeoutMs: 30000 });
}
export async function repairSleepRecovery(inspectionToken: string): Promise<SleepRecoveryReceipt> {
  requireNative();
  return invoke('sleepRecovery.repair', { inspectionToken, confirmed: true }, { timeoutMs: 15000 });
}
export async function exportSleepRecoveryFeedback(feedback: SleepRecoveryFeedback): Promise<{ ok: boolean; path?: string; uploaded: false; reason?: string }> {
  requireNative();
  return invoke('sleepRecovery.exportFeedback', feedback, { timeoutMs: 60000 });
}


export interface AutomaticSleepRecoveryStatus {
  ok: boolean;
  enabled: boolean;
  statusRevision?: number;
  phase: 'idle' | 'off' | 'wake-proof-wait' | 'waiting' | 'command-wait' | 'game-wait' | 'session-wait' | 'settle-wait' | 'inspecting' | 'confirm-wait' | 'verifying' | 'recorded' | 'blocked';
  generation: number;
  reason?: string;
  healthVerified: false;
  logPath?: string;
  scope?: 'steam';
  steamInputRecovery?: { status?: 'unknown' | 'context-current' | 'waiting-controller' | 'blocked' | 'stale-context'; reason?: string; contextMatched?: boolean; repairable?: boolean; gameInputVerified?: false } | null;
  steamRecovery?: { status?: 'unknown' | 'current' | 'blocked' | 'stale-ui'; reason?: string; associationVerified?: boolean; repairable?: boolean; appid?: number } | null;
}
export async function getAutomaticSleepRecovery(permit: NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>, signal?: AbortSignal): Promise<AutomaticSleepRecoveryStatus> {
  requireNative();
  if (!permit.current()) throw new Error('电源状态已改变，自动修复状态暂未确认');
  return invoke('sleepRecovery.autoGet', permit.wire, { timeoutMs: 10000, signal });
}
let pendingAutomaticSleepRecoverySave: Promise<AutomaticSleepRecoveryStatus> | undefined;
export function getPendingAutomaticSleepRecoverySave(): Promise<AutomaticSleepRecoveryStatus> | undefined {
  return pendingAutomaticSleepRecoverySave;
}
export async function setAutomaticSleepRecovery(enabled: boolean, options: import('./bootModeGlobalPreferences').BootPreferenceWrite = {}, permit?: NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>): Promise<AutomaticSleepRecoveryStatus> {
  requireNative();
  if (pendingAutomaticSleepRecoverySave) throw new Error('自动修复设置正在保存，请等待结果。');
  const write = captureBootPreferenceWrite(options);
  if (permit ? !permit.current() : !write.bootContext) throw new Error('电源状态已改变，请重新操作');
  const pending = invoke<AutomaticSleepRecoveryStatus>('sleepRecovery.autoSet', { enabled, ...permit?.wire, ...(write.origin ? { origin: write.origin } : {}), ...(write.bootContext ? { bootContext: write.bootContext } : {}) }, { timeoutMs: 15000 });
  pendingAutomaticSleepRecoverySave = pending;
  try { return await pending; }
  finally { pendingAutomaticSleepRecoverySave = undefined; }
}
