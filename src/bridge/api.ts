// Semantic wrappers around the native shell IPC commands.
// Names mirror exactly what native/main.cpp registers (fs.*, shell.*, app.*, os.*, dialog.*, window.*, registry.*).
import { invoke, on } from './ipc';
import { captureBug } from '../bug-report/client';
import { BUG_REPORTING_AVAILABLE } from '../bug-report/availability';
import { createSteamInstallationReader } from './steamInstallationFacts';
import type { VirtualStartProtectionState } from './virtualOutputStatus';
import type { TdpObservationContext } from './tdpStaticDiagnostics';
import { captureBootPreferenceWrite, type BootPreferenceWrite, type BootPreferenceContext } from './bootModeGlobalPreferences';
import type { MouseBootContext } from './gameproc';
import { beginSharedPowerLifecycleReadback, captureSharedPowerPublicationPermit, getSharedPowerLifecycle, isSharedPowerLifecycleAdmitted, sharedPowerOperationKey, sharedPowerWriteScope, type SharedPowerLifecycleSnapshot, type SharedPowerWriteScope } from './powerLifecycleState';

// Optional correlation metadata for the top game menu's one-shot handover.
// It is diagnostic provenance, not authorization or a human-gesture receipt.
export interface WindowActionEvidence {
  diagnosticAction: 'game-recognition-switch-program';
  diagnosticActionId: string;
  requestedAtUnixMs: number;
  diagnosticActivation?: 'gamepad-engine' | 'trusted-touch' | 'trusted-pen' | 'trusted-mouse' | 'trusted-other' | 'scripted' | 'unknown';
  diagnosticEventTrusted?: boolean;
  // Finite integer clamped to 0..3 by the activation evidence reader.
  diagnosticClickDetail?: number;
  diagnosticInputRoute?: 'direct' | 'system-touch';
}
export type ScopedWindowActionEvidence = WindowActionEvidence & {
  powerScope: SharedPowerWriteScope;
  powerPublicationRevision: number;
};
type TaskViewHandoverEvidence = ScopedWindowActionEvidence | {
  diagnosticAction: 'controller-shortcut-switch-program';
  diagnosticActionId: string;
  requestedAtUnixMs: number;
  powerScope: SharedPowerWriteScope;
  powerPublicationRevision: number;
};

export interface RunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  retiredCleanupCompleted?: true;
}

export const fs = {
  // Read-only file/shortcut icon; native returns a bounded grayscale PNG data URL.
  getFileIcon: (path: string) =>
    invoke<string | null>('fs.getFileIcon', { path }, { timeoutMs: 6000 }),
  // Fan small-file reads opt into a complete, size-bounded native range receipt.
  // Other consumers retain the existing command and default waiting behavior.
  readTextFile: (path: string, maxBytes = 1 << 20, options?: { timeoutMs?: number; signal?: AbortSignal; bounded?: boolean; textEncoding?: 'windows-config'; powerScope?: SharedPowerWriteScope; powerPublicationRevision?: number }): Promise<string> => {
    if (!options?.bounded) return invoke<string>('fs.readTextFile', { path, maxBytes,
      ...(options?.textEncoding ? { textEncoding: options.textEncoding } : {}),
      ...(options?.powerScope ? { powerScope: options.powerScope } : {}),
      ...(options?.powerPublicationRevision !== undefined ? { powerPublicationRevision: options.powerPublicationRevision } : {}) }, options);
    if(options.powerScope || options.powerPublicationRevision !== undefined)return Promise.reject(new Error('SCOPED_RANGE_READ_UNSUPPORTED'));
    if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) return Promise.reject(new Error('FILE_READ_LIMIT_INVALID'));
    return invoke<{ content: string; offset: number; size: number }>('fs.readTextRange',
      { path, offset: 0, maxBytes }, { timeoutMs: options.timeoutMs, signal: options.signal }).then(receipt => {
      if (!receipt || typeof receipt.content !== 'string' || receipt.offset !== 0 || !Number.isSafeInteger(receipt.size) || receipt.size < 0)
        throw new Error('FILE_READ_RECEIPT_INVALID');
      if (receipt.size > maxBytes) throw new Error('FILE_READ_LIMIT_EXCEEDED');
      if (new TextEncoder().encode(receipt.content).byteLength !== receipt.size)
        throw new Error('FILE_READ_RECEIPT_INVALID');
      return receipt.content;
    });
  },
  writeTextFile: (path: string, content: string) =>
    invoke<boolean>('fs.writeTextFile', { path, content }),
  // 原子写：native 端先写临时文件再 MoveFileEx 替换；替换失败必须 reject，禁止 UI 将未落盘状态视为成功。
  gameCustomWriteTicket: (timeoutMs: number, powerScope?: SharedPowerWriteScope) => invoke<number>('fs.gameCustomWriteTicket', powerScope ? { powerScope } : {}, { timeoutMs }),
  gameCustomWriteStatus: (ticket: number, timeoutMs: number, signal?: AbortSignal) => invoke<{ticket: number; state: string}>('fs.gameCustomWriteStatus', { ticket }, { timeoutMs, signal }),
  gameCustomWriteCurrent: (timeoutMs: number, signal?: AbortSignal, powerScope?: SharedPowerWriteScope) => invoke<{ticket: number; state: string; remainingMs: number}>('fs.gameCustomWriteCurrent', powerScope ? { powerScope } : {}, { timeoutMs, signal }),
  onGameCustomWriteSettled: (listener: (ticket: number) => void) => on('fs.gameCustomWriteSettled', data => {
    const ticket = (data as {ticket?: number} | undefined)?.ticket;
    if (typeof ticket === 'number' && Number.isSafeInteger(ticket) && ticket > 0) listener(ticket);
  }),
  losslessSettingsWriteTicket: (powerScope: SharedPowerWriteScope, timeoutMs: number, signal?: AbortSignal) => invoke<number>('fs.losslessSettingsWriteTicket', { powerScope }, { timeoutMs, signal }),
  losslessSettingsWriteStatus: (ticket: number, timeoutMs: number, signal?: AbortSignal) => invoke<{ticket: number; state: string}>('fs.losslessSettingsWriteStatus', { ticket }, { timeoutMs, signal }),
  losslessSettingsWriteCurrent: (powerScope: SharedPowerWriteScope, timeoutMs: number, signal?: AbortSignal) => invoke<{ticket: number; state: string; remainingMs: number}>('fs.losslessSettingsWriteCurrent', { powerScope }, { timeoutMs, signal }),
  writeTextFileAtomic: async (path: string, content: string, timeoutMs?: number, options?: {
    expectedContent?: string | null; fanDeploymentRecord?: boolean; powerScope?: SharedPowerWriteScope; powerPublicationRevision?: number;
    requireExactPowerPublication?: boolean;
    gameCustomWriteTicket?: number; losslessSettingsWriteTicket?: number; losslessCreateOnly?: boolean; signal?: AbortSignal;
  } & BootPreferenceWrite): Promise<void> => {
    const submitted=captureBootPreferenceWrite(options??{});
    if(options?.fanDeploymentRecord&&!submitted.bootContext)throw Error('FAN_DEPLOYMENT_BOOT_CONTEXT_REQUIRED');
    const ok = await invoke<boolean>('fs.writeTextFileAtomic', { path, content,
      ...(options && Object.prototype.hasOwnProperty.call(options,'expectedContent') ? { textEncoding: 'windows-config', expectedContent: options.expectedContent } : {}),
      ...(submitted.bootContext?{origin:submitted.origin,bootContext:submitted.bootContext}:{}),
      ...(options?.fanDeploymentRecord?{fanDeploymentRecord:true}:{}),
      ...(options?.powerScope?{powerScope:options.powerScope}:{}),
      ...(options?.powerPublicationRevision!==undefined?{powerPublicationRevision:options.powerPublicationRevision}:{}),
      ...(options?.requireExactPowerPublication?{requireExactPowerPublication:true}:{}),
      ...(options?.gameCustomWriteTicket!==undefined?{gameCustomWriteTicket:options.gameCustomWriteTicket}:{}),
      ...(options?.losslessCreateOnly ? {losslessCreateOnly:true} : {}),
      ...(options?.losslessSettingsWriteTicket!==undefined?{losslessSettingsWriteTicket:options.losslessSettingsWriteTicket}:{}) }, { timeoutMs, signal:options?.signal });
    if (!ok) throw new Error(`原子写入失败: ${path}`);
  },
  exists: (path: string, timeoutMs?: number, signal?: AbortSignal) => invoke<boolean>('fs.exists', { path }, { timeoutMs, signal }),
  // FAN-927 §2.2：部署边界只需要对**少量清单文件**取摘要。复用 native 进程内 SHA-256，
  // 不再为每个依赖文件起一次 certutil 子进程；正常开启不遍历依赖目录。
  sha256File: (path: string) => invoke<string>('fs.sha256File', { path }, { timeoutMs: 15000 }),
  readDir: (path: string, options?: { timeoutMs?: number; signal?: AbortSignal; powerScope?: SharedPowerWriteScope; powerPublicationRevision?: number }) =>
    invoke<any[]>('fs.readDir', { path, ...(options?.powerScope?{powerScope:options.powerScope}:{}),
      ...(options?.powerPublicationRevision!==undefined?{powerPublicationRevision:options.powerPublicationRevision}:{}) }, options),
  stat: (path: string, options?: { allowMissing?: boolean }) => invoke<any>('fs.stat', { path, ...(options?.allowMissing ? { allowMissing: true } : {}) }),
  mkdir: (path: string, timeoutMs?: number, options: BootPreferenceWrite & {
    powerScope?: SharedPowerWriteScope; powerPublicationRevision?: number;
  } = {}) => {
    const submitted=captureBootPreferenceWrite(options);
    return invoke<boolean>('fs.mkdir', { path, ...(submitted.bootContext?{origin:submitted.origin,bootContext:submitted.bootContext}:{}),
      ...(options.powerScope ? {powerScope: options.powerScope} : {}),
      ...(options.powerPublicationRevision !== undefined ? {powerPublicationRevision: options.powerPublicationRevision} : {}) }, { timeoutMs });
  },
  remove: (path: string) => invoke<boolean>('fs.remove', { path }),
  rename: (from: string, to: string) => invoke<boolean>('fs.rename', { from, to }),
};

// Unified settings writes are handled by native so the backup and the main
// document are protected by one cross-process transaction.
export interface InputRuntimePower { generation: number; observedNotificationSequence?: number; }
const settingsResetTimeoutMs = 15000;
export const settingsStore = {
  resetAll: (path: string, defaults: Record<string, unknown>, localPreferences: Record<string, string>,
    power: { powerScope: SharedPowerWriteScope; powerPublicationRevision: number }) =>
    invoke<{ ok: boolean; allSettingsReset: boolean; backupReady: boolean; backups: string[] }>('settings.reset',
      { path, defaults, localPreferences, ...power, requestedAtUnixMs: Date.now(), confirm: 'reset-all-ymcc-settings' }, { timeoutMs: settingsResetTimeoutMs }),
  // Native owns the effective PowerControl root, including the supported override.
  location: () => invoke<{ directory: string; file: string; backup: string }>('settings.location', {}, { timeoutMs: 10000 }),
  reset: (path: string, defaults: Record<string, unknown>, powerScope: SharedPowerWriteScope) => invoke<{ ok: boolean; backups: string[]; protectedDataRecovered: boolean }>('settings.reset', { path, defaults, powerScope, requestedAtUnixMs: Date.now(), confirm: 'reset-application-settings' }, { timeoutMs: settingsResetTimeoutMs }),
  read: (path: string, stamp: string | null) => invoke<{ stamp: string; unchanged: boolean; content?: string; readFault?: string }>('settings.read', { path, stamp }),
  write: (path: string, content: string, transaction?: { baseline: Record<string, any>; initialize?: boolean; expectedInputRevision?: number; guardBootMode?: boolean; inputRuntimePower?: InputRuntimePower; readPreimage?: { main: string; backup?: string }; powerScope?: SharedPowerWriteScope; powerPublicationRevision?: number; expectedCcdLease?: { generation: number; mode: number } }) =>
    invoke<boolean | { ok: boolean; content: string; stamp?: string; reason?: string; writeStarted?: boolean; startProtection?: VirtualStartProtectionState }>('settings.write', { path, content, ...transaction }),
  writeQuickApps: (path: string, content: string, baseline: Record<string, any>, power: { powerScope: SharedPowerWriteScope; powerPublicationRevision: number }) =>
    invoke<{ ok: boolean; content: string; stamp?: string; reason?: string; startProtection?: VirtualStartProtectionState }>('settings.quickApps.write', { path, content, baseline, ...power }),
  writeFanPreset: (path: string, content: string, baseline: Record<string, any>, scope: 'select' | 'edit') =>
    invoke<{ ok: boolean; content: string; stamp?: string; reason?: string; startProtection?: VirtualStartProtectionState }>('settings.fanPreset.write', { path, content, baseline, scope }),
  writeControllerLighting: (path: string, content: string, baseline: Record<string, any>, scope: 'brightness' | 'speed', power: { powerScope: SharedPowerWriteScope; powerPublicationRevision: number }) =>
    invoke<{ ok: boolean; content: string; stamp?: string; reason?: string }>('settings.controllerLighting.write', { path, content, baseline, scope, ...power }),
  writeMonitorUnderlay: (path: string, content: string, baseline: Record<string, any>, power?: { powerScope: SharedPowerWriteScope; powerPublicationRevision?: number }) =>
    invoke<{ ok: boolean; content: string; stamp?: string; reason?: string }>('settings.monitorUnderlay.write', { path, content, baseline, ...power }),
  writeMonitorEditor: (path: string, content: string, transaction: { baseline: Record<string, any>; expectedInputRevision?: number; guardBootMode?: boolean; powerScope?: readonly [number, number, number]; powerPublicationRevision?: number }) =>
    invoke<{ ok: boolean; content: string; stamp?: string; reason?: string; startProtection?: VirtualStartProtectionState }>('settings.monitorEditor.write', { path, content, ...transaction }),
  writeFanBootPreference: (expected: boolean, enabled: boolean) =>
    invoke<unknown>('settings.fanBoot.write', { expected, enabled }),
  writeWallpaperPosition: (expected: import('./backgroundPosition').BackgroundPosition, position: import('./backgroundPosition').BackgroundPosition, power: { powerScope: SharedPowerWriteScope; powerPublicationRevision: number }) =>
    invoke<unknown>('settings.wallpaperPosition.write', { expected, position, ...power }),
  writeWallpaperTuning: (channel: 'opacity' | 'blur', expected: number, value: number, power: { powerScope: SharedPowerWriteScope; powerPublicationRevision: number }) =>
    invoke<unknown>('settings.wallpaperTuning.write', { channel, expected, value, ...power }),
  writeKeyFeedbackLevel: (channel: import('./keyFeedback').KeyFeedbackChannel, expected: Required<import('./keyFeedback').KeyFeedbackSettings>, level: import('./keyFeedback').KeyFeedbackLevel, power: { powerScope: SharedPowerWriteScope; powerPublicationRevision: number }) =>
    invoke<unknown>('settings.keyFeedback.write', { channel, expected, level, ...power }),
};

export interface WakePasswordState {
  ok: boolean;
  known: boolean;
  enabled: boolean;
  mixed: boolean;
  ac: number;
  dc: number;
  win32Error: number;
  stage?: string;
  changed?: boolean;
  reactivated?: boolean;
  reactivationError?: number;
  rollbackOk?: boolean;
  preferenceSaved?: boolean;
}

// No scheme argument by design: native only targets YMCC's fixed power GUID.
export const wakePassword = {
  set: (enabled: boolean, options: BootPreferenceWrite & {
    powerAdmission: (Required<Pick<ShellIntentAdmission, 'expectedPowerGeneration' | 'expectedPowerNotificationSequence'>> &
      Pick<ShellIntentAdmission, 'expectedPowerSuspendSerial'> & { powerPublicationRevision: number }) | null | undefined;
  }) => {
    const submitted=captureBootPreferenceWrite(options);
    const power = options?.powerAdmission;
    if (!power || !Number.isSafeInteger(power.expectedPowerGeneration) || power.expectedPowerGeneration <= 0 ||
        !Number.isSafeInteger(power.powerPublicationRevision) || power.powerPublicationRevision < 0 ||
        !Number.isSafeInteger(power.expectedPowerNotificationSequence) || power.expectedPowerNotificationSequence < 0 ||
        (power.expectedPowerSuspendSerial !== undefined && (!Number.isSafeInteger(power.expectedPowerSuspendSerial) || power.expectedPowerSuspendSerial < 0)))
      throw new Error('电源状态未确认或已变化，请在唤醒后重试');
    return invoke<WakePasswordState>('power.wakePassword.set', { enabled,
      expectedPowerGeneration: power.expectedPowerGeneration,
      expectedPowerNotificationSequence: power.expectedPowerNotificationSequence,
      powerPublicationRevision: power.powerPublicationRevision,
      ...(power.expectedPowerSuspendSerial === undefined ? {} : { expectedPowerSuspendSerial: power.expectedPowerSuspendSerial }),
      ...(submitted.origin ? { origin: submitted.origin } : {}), ...(submitted.bootContext ? { bootContext:submitted.bootContext } : {}) }, { timeoutMs: 15000 });
  },
};

export const keyboard = {
  open: () => invoke<boolean>('keyboard.open'),
};

export interface LosslessRuntimeIdentity { exe:string;pid:number;processCreated:string; }
export interface LosslessRuntimeReceipt {known:boolean;running:boolean;readable:boolean;pid:number;processCreated:string;path:string;button:string;status:string;reason:string;configRevision:number;observedAt?:number;powerGeneration?:number;powerNotificationSequence?:number;powerSuspendSerial?:number;}
export interface LosslessActivation { ok:boolean;enabled:boolean|null;invoked:boolean;pending:boolean;cancelled:boolean;reason:string;stopInvoked?:boolean;restarted?:boolean;refreshAttempted?:boolean;windowRefreshed?:boolean;refreshReason?:string;refreshMethod?:number;refreshMethodName?:string;refreshApiAccepted?:boolean;refreshFrameAccepted?:boolean;refreshRedrawAccepted?:boolean;refreshTopAccepted?:boolean;refreshForegroundAccepted?:boolean;failureResetRequested?:boolean;failureResetAttempted?:boolean;failureResetTerminated?:boolean;failureResetClosed?:boolean;failureResetReason?:string;failureResetError?:number;retryCount?:number;scalingTimedOut?:boolean; }
type LosslessControlPower = NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>['wire'];
// LS launch and UIA share exact process identity. No generic focus/input fallback.
export const losslessRuntime = {
  fileVersion: (exe: string) => invoke<number[]|null>('lossless.supportsLsfg4', {exe,fileVersion:true}, {timeoutMs:1500}),
  supportsLsfg4: (exe: string) => invoke<boolean>('lossless.supportsLsfg4', {exe}, {timeoutMs:1500}),
  initialHdr: (target?: {pid:number;processCreated:string;path:string}) =>
    invoke<boolean>('lossless.initialHdr', target ? {pid:target.pid,processCreated:target.processCreated,path:target.path} : {}, {timeoutMs:1500}),
  detect: () => invoke<LosslessRuntimeReceipt>('lossless.detect', {}, {timeoutMs:4000}),
  watch: (active:boolean,detailed:boolean,signal?:AbortSignal) => invoke<boolean>('lossless.watch', {active,detailed}, {timeoutMs:3000,signal}),
  ensureRunning: (exe: string, power: LosslessControlPower) => invoke<{ok:boolean;started:boolean;reused:boolean;pid:number;processCreated:string;path:string;reason:string;win32Error:number}>(
    'lossless.ensureRunning', {exe,...power}, {timeoutMs:5000}),
  observe: (identity:LosslessRuntimeIdentity) => invoke<{ok:boolean;button:string;status:string}>(
    'lossless.getState', identity, {timeoutMs:4000}),
  resetFailed: (request:LosslessRuntimeIdentity & {retryAttempt:number}, power: LosslessControlPower) => invoke<LosslessActivation>(
    'lossless.resetFailed', {...request,trigger:'scaling-ipc-timeout',...power}, {timeoutMs:2500}),
  ensureScaling: (request:LosslessRuntimeIdentity & {gamePath:string;gamePid?:number;gameProcessCreated?:string;profileTitle:string;reapply?:boolean;refreshWindow?:boolean;resetOnFailure?:boolean;retryAttempt?:number}, power: LosslessControlPower) => invoke<LosslessActivation>(
    'lossless.ensureScaling', {...request,...power}, {timeoutMs:13000}),
};

// The same native low-priority catalog owner used at YMCC startup.
export const optiClient = {
  mutate: (program: string, args: string[], scope: SharedPowerWriteScope, publicationRevision: number) =>
    invoke<RunResult>('optiClient.mutate', {
      program, args, timeoutMs: 60000, expectedPowerGeneration: scope[0], expectedPowerSuspendSerial: scope[1],
      expectedPowerNotificationSequence: scope[2], expectedPowerPublicationRevision: publicationRevision,
    }, { timeoutMs: 70000 }),
  prepareCatalog: (powerScope: SharedPowerWriteScope, powerPublicationRevision: number, executablePath?: string) =>
    invoke<{status:'prepared'|'running'|'unavailable'|'busy'|'cancelled'|'error';exitCode?:number;focused?:boolean}>(
      'optiClient.prepareCatalog', { powerScope, powerPublicationRevision, ...(executablePath ? { executablePath } : {}) }),
};

export type ShellCleanupReceipt = {key:string;pid:number;processCreated:string;path:string};
export type PendingShellCleanup = ShellCleanupReceipt & {disposition:'reserved'|'running'|'unconfirmed'};
type ShellCleanupDisposition = PendingShellCleanup['disposition']|'completed'|'not_dispatched'|'unknown';

export interface ShellIntentAdmission {
  expectedPowerGeneration:number;
  expectedPowerNotificationSequence?:number;
  expectedPowerSuspendSerial?:number;
  expectedPowerPublicationRevision?:number;
  expectedMirrorPeer?:{connection:string;runId:string;connectionRevision:number};
  requireSleepPowerPlanEnabled?:true;
  expectedSleepPowerPlanActiveScheme?:string;
  reportSettledCleanup?:true;
  cleanupCompletion?: ShellCleanupReceipt;
}
export const shell = {
  run: (program: string, args: string[] = [], timeoutMs = 30000, tdpObservation?: TdpObservationContext, intentAdmission?: ShellIntentAdmission, bootContext?:BootPreferenceContext) => {
    if(intentAdmission!==undefined&&(!intentAdmission||!Number.isSafeInteger(intentAdmission.expectedPowerGeneration)||intentAdmission.expectedPowerGeneration<=0))throw Error('SHELL_INTENT_INVALID_GENERATION');
    if(intentAdmission?.expectedPowerNotificationSequence!==undefined&&(!Number.isSafeInteger(intentAdmission.expectedPowerNotificationSequence)||intentAdmission.expectedPowerNotificationSequence<0))throw Error('SHELL_INTENT_INVALID_NOTIFICATION_SEQUENCE');
    const expectedPowerSuspendSerial = intentAdmission?.expectedPowerSuspendSerial;
    if(expectedPowerSuspendSerial!==undefined&&(!Number.isSafeInteger(expectedPowerSuspendSerial)||expectedPowerSuspendSerial<0))throw Error('SHELL_INTENT_INVALID_SUSPEND_SERIAL');
    const expectedPowerPublicationRevision = intentAdmission?.expectedPowerPublicationRevision;
    if(expectedPowerPublicationRevision!==undefined&&(!Number.isSafeInteger(expectedPowerPublicationRevision)||expectedPowerPublicationRevision<0||
      expectedPowerSuspendSerial===undefined||intentAdmission?.expectedPowerNotificationSequence===undefined))throw Error('SHELL_INTENT_INVALID_POWER_PUBLICATION');
    const nativeTimeout = Math.max(100, Math.min(600000, Math.round(timeoutMs)));
    // Native 负责终止超时进程树；前端只提供稍晚的保险超时，避免响应链异常时 Promise 永久悬挂。
    return invoke<RunResult>(
      'shell.run',
      { program, args, timeoutMs: nativeTimeout, ...(tdpObservation ? { tdpObservation } : {}), ...(intentAdmission===undefined?{}:{expectedPowerGeneration:intentAdmission.expectedPowerGeneration,...(intentAdmission.expectedPowerNotificationSequence===undefined?{}:{expectedPowerNotificationSequence:intentAdmission.expectedPowerNotificationSequence}),...(intentAdmission.expectedMirrorPeer===undefined?{}:{expectedMirrorPeer:intentAdmission.expectedMirrorPeer}),...(intentAdmission.requireSleepPowerPlanEnabled===true?{requireSleepPowerPlanEnabled:true,expectedSleepPowerPlanActiveScheme:intentAdmission.expectedSleepPowerPlanActiveScheme}:{}),...(intentAdmission.reportSettledCleanup===true?{reportSettledCleanup:true,...(intentAdmission.cleanupCompletion?{cleanupCompletion:intentAdmission.cleanupCompletion}:{})}:{})}),...(bootContext===undefined?{}:{bootContext:structuredClone(bootContext)}), ...(expectedPowerSuspendSerial===undefined?{}:{expectedPowerSuspendSerial}), ...(expectedPowerPublicationRevision===undefined?{}:{expectedPowerPublicationRevision}) },
      { timeoutMs: nativeTimeout + 5000 },
    );
  },
  readCleanupCompletion: (receipt: ShellCleanupReceipt, signal?:AbortSignal) => invoke<{completed:boolean;disposition:ShellCleanupDisposition}>('shell.readCleanupCompletion', receipt, {timeoutMs:3000,signal}),
  pendingCleanupCompletions: (signal?:AbortSignal) => invoke<PendingShellCleanup[]>('shell.pendingCleanupCompletions', {}, {timeoutMs:3000,signal}),
  open: (url: string, permit: Pick<NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>, 'wire' | 'current'>, options?: { timeoutMs: number }) =>
    permit.current() ? invoke<boolean>('shell.open', { url, ...permit.wire }, options) : Promise.resolve(false),
  execute: (program: string, args: string[] = [], bootContext?: MouseBootContext,
    permit?: Pick<NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>, 'wire' | 'current'>,
    startup?: {id:string; token:string} | {quickAppGrant: {id?:unknown}}) =>
    bootContext === undefined ? invoke<boolean>('shell.execute', { program, args }) :
      permit?.current() ? invoke<boolean>('shell.execute', {
        program, args, bootContext, ...permit.wire,
        ...(startup ? 'quickAppGrant' in startup ? { quickAppGrant: startup.quickAppGrant } : { commonStartup: startup } : {}),
      }) : Promise.resolve(false),
  // 复用原生返回桌面动作，回执只表示 Win+D 输入已被接受。
  returnDesktop: (permit: Pick<NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>, 'wire' | 'current'>) =>
    permit.current() ? invoke<boolean>('shell.returnDesktop', permit.wire, { timeoutMs: 6000 }) : Promise.resolve(false),
  // Windows 程序切换：native 在受超时监管的独立进程中调用系统 Shell API。
  taskView: (power: { powerScope: SharedPowerWriteScope; powerPublicationRevision: number }, signal?: AbortSignal) => invoke<boolean>('shell.taskView',
    { requestedAtUnixMs: Date.now(), powerScope: power.powerScope, powerPublicationRevision: power.powerPublicationRevision }, { timeoutMs: 6000, signal }),
  taskViewWithEvidence: (evidence: TaskViewHandoverEvidence, signal?: AbortSignal) =>
    invoke<boolean>('shell.taskView', evidence, { timeoutMs: 6000, signal }),
  hidden: (program: string, args: string[] = [], timeoutMs?: number, creationReceipt = false,
    options: BootPreferenceWrite & { powerScope?: SharedPowerWriteScope; powerPublicationRevision?: number; mutationTicket?: number } = {}) => {
    const submitted = captureBootPreferenceWrite(options);
    return invoke<{ ok: boolean; pid?: number; creationReceipt?: number; processCreated?: boolean; errorCode?: string; win32Error?: number }>(
      'shell.hidden', { program, args, ...(creationReceipt ? { creationReceipt: 1 } : {}),
        ...(options.powerScope ? { powerScope: options.powerScope } : {}),
        ...(options.powerPublicationRevision!==undefined?{powerPublicationRevision:options.powerPublicationRevision}:{}),
        ...(options.mutationTicket ? { mutationTicket: options.mutationTicket } : {}),
        ...(submitted.bootContext ? {origin:submitted.origin,bootContext:submitted.bootContext} : {}) }, { timeoutMs });
  },
};

export interface RtssStopIfNoGameResult {
  ok: boolean;
  attempted: number;
  stopped: number;
  pending: number;
  error: number;
  reason: string;
  targets?: unknown[];
}

export interface RtssReloadResult {
  ok: boolean;
  profileDispatchCompleted?: boolean;
  error?: string;
  win32Error?: number;
  path?: string;
  errorCode?: string;
  bridgeCode?: number;
  bridgeState?: string;
  bridgeMaintenanceDeferred?: boolean;
}

// Profile SDK calls run in a disposable helper (never loaded into YMCC).
// Layout loads run inside RTSS via its client plugin and return a completion ACK.
type RtssOverlayWrite = BootPreferenceWrite & {powerScope:SharedPowerWriteScope;powerPublicationRevision:number};
export const rtss = {
  prepareExclusions: (dir: string, options:RtssOverlayWrite) => {
    const submitted=captureBootPreferenceWrite(options);
    return invoke<RtssReloadResult & {exclusionCommittedMask?:number;exclusionVerifiedMask?:number;exclusionDirectoryCreated?:boolean}>('rtss.prepareExclusions', {
      dir,powerScope:options.powerScope,powerPublicationRevision:options.powerPublicationRevision,
      ...(submitted.bootContext?{origin:submitted.origin,bootContext:submitted.bootContext}:{}),
    }, {timeoutMs: 10000});
  },
  start: (dir: string, options:RtssOverlayWrite) => {
    const submitted=captureBootPreferenceWrite(options);
    return invoke<RtssReloadResult & {alreadyRunning?:boolean;launchDispatched?:boolean;pid?:number;processCreated?:string}>('rtss.start', {
      dir,powerScope:options.powerScope,powerPublicationRevision:options.powerPublicationRevision,
      ...(submitted.bootContext?{origin:submitted.origin,bootContext:submitted.bootContext}:{}),
    }, {timeoutMs: 10000});
  },
  stopIfNoGame: (powerScope:SharedPowerWriteScope,powerPublicationRevision:number) =>
    invoke<RtssStopIfNoGameResult>('rtss.stopIfNoGame', {powerScope,powerPublicationRevision}, { timeoutMs: 35000 }),
  setAffinityExact: (pid: number, processCreated: string, path: string) => invoke<{
    ok: boolean; matched: boolean; applied: boolean; error: number; reason: string;
  }>('rtss.setAffinityExact', { pid, processCreated, path }, { timeoutMs: 5000 }),
  reloadProfiles: (dllPath: string, options:RtssOverlayWrite & {refreshFrameLimitUi?:boolean;requireFrameLimitUi?:boolean;requestedFrameLimitFps?:number}) => {
    const submitted=captureBootPreferenceWrite(options);
    return invoke<RtssReloadResult>('rtss.reloadProfiles', { dllPath,
      ...(options.refreshFrameLimitUi?{refreshFrameLimitUi:true,requireFrameLimitUi:options.requireFrameLimitUi===true}:{}),
      ...(options.refreshFrameLimitUi&&options.requestedFrameLimitFps!==undefined?{requestedFrameLimitFps:options.requestedFrameLimitFps}:{}),
      ...(submitted.bootContext?{origin:submitted.origin,bootContext:submitted.bootContext}:{}),
      powerScope:options.powerScope,powerPublicationRevision:options.powerPublicationRevision });
  },

};

export interface TdpDaemonResponse {
  version: number;
  requestId: string;
  ok: boolean;
  rc: number;
  error?: string;
  result?: Record<string, unknown>;
}

export const tdpDaemon = {
  start: (powerScope: SharedPowerWriteScope, powerPublicationRevision: number, tdpObservation?: TdpObservationContext) =>
    invoke<{ ok: boolean }>('tdpDaemon.start', { powerScope, powerPublicationRevision, ...(tdpObservation ? { tdpObservation } : {}) }),
  request: (op: 'ping' | 'set' | 'resume' | 'quit', args: Record<string, unknown> = {}, timeoutMs = 3000, tdpObservation?: TdpObservationContext, power?: { powerScope: SharedPowerWriteScope; powerPublicationRevision: number }) =>
    invoke<TdpDaemonResponse>('tdpDaemon.request', { op, args, timeoutMs, ...(tdpObservation ? { tdpObservation } : {}), ...power }, { timeoutMs: timeoutMs + 1000 }),
};

export type PowerLifecyclePhase = 'ready' | 'suspending' | 'suspended' | 'resuming';
export interface PowerLifecycleState {
  phase: PowerLifecyclePhase;
  generation: number;
  hardwareWritesAllowed: boolean;
  inputReady: boolean;
  /** Durable wake admission for automatic recovery, including a recreated WebView. */
  resumeReady: boolean;
  /** Paired OS fact; useful to an explicit click before automatic admission. */
  physicalWakeObserved?: boolean;
  hibernateAvailable: boolean;
  /** Coherent public power metadata; absent only on older native providers. */
  known?: boolean;
  notificationPending?: boolean;
  publicationRevision?: number;
  observedNotificationSequence?: number;
  suspendSerial?: number;
  /** Fan device-session generation can refine the shared system generation. */
  sharedGeneration?: number;
}

export interface PowerResumeCompleteMeta {
  daemonRequired: boolean;
  daemonReady: boolean;
}

export interface FanManualWakeResult {
  ok: boolean;
  generation: number;
  phase?: PowerLifecyclePhase;
  reason?: string;
  admitted?: boolean;
  resumeScheduled?: boolean;
  resumeDisposition?: 'registered' | 'not-registered' | 'awaiting-power';
}

export type FanStartupOffDocument = { generation: string; navigationId: string };
export type FanStartupOffRequest = { offSequence: number; offDocument: FanStartupOffDocument };
type FanStartupOffReply = {
  ok: boolean;
  offSequence?: number;
  state?: 'applied' | 'retired' | 'waiting_for_new_boundary' | 'superseded';
};

export const powerLifecycle = {
  // Lifecycle reads must not leave callers waiting forever while native is
  // recovering from a power transition.
  get: (timeoutMs = 3000, signal?: AbortSignal) => invoke<PowerLifecycleState>('power.lifecycle', {}, { timeoutMs, signal }),
  /** Actual OS wake for Fan only; does not commit shared input/game recovery. */
  getForFan: (timeoutMs = 3000) => invoke<PowerLifecycleState>('power.fanLifecycle', {}, { timeoutMs }),
  fanStartupOffDocument: async (): Promise<FanStartupOffDocument | null> => {
    type Context = { generation?: string; documentNavigationId?: string };
    const ready = (window as Window & { __YMCC_STARTUP_READY__?: Context }).__YMCC_STARTUP_READY__;
    const context = ready ?? await invoke<Context>('window.renderContext', {}, { timeoutMs: 1500 });
    return typeof context?.generation === 'string' && /^[1-9]\d*$/.test(context.generation) &&
      typeof context.documentNavigationId === 'string' && /^[1-9]\d*$/.test(context.documentNavigationId)
      ? { generation: context.generation, navigationId: context.documentNavigationId } : null;
  },
  cancelFanStartupWake: (request: FanStartupOffRequest) =>
    invoke<FanStartupOffReply>('power.fanCancelStartupWake', request, { timeoutMs: 3000 }),
  readFanStartupOff: (request: FanStartupOffRequest) =>
    invoke<FanStartupOffReply>('power.fanStartupOffStatus', request, { timeoutMs: 3000 }),
  completeResume: (generation: number, meta: PowerResumeCompleteMeta, suspendSerial: number) =>
    invoke<{ ok: boolean; reason?: string; generation: number; suspendSerial?: number; inputReady?: boolean; daemonRequired?: boolean; daemonReady?: boolean }>(
      'power.resumeComplete',
      { generation, ...meta, suspendSerial },
    ),
  /** Fan-only rescue. A lost acknowledgement must release the manual owner;
   * timeout retires this observer only and never cancels/repeats native work. */
  manualFanWake: (generation?: number, observedWakeOnly = false, continueReadyOnly = false) =>
    invoke<FanManualWakeResult>('power.fanManualWake', {
      generation, ...(observedWakeOnly ? { observedWakeOnly } : {}), ...(continueReadyOnly ? { continueReadyOnly } : {}),
    }, { timeoutMs: 3000 }),
};

export interface HibernateState {
  supported: boolean;
  supportedKnown: boolean;
  enabled: boolean;
  enabledKnown: boolean;
  fullS4Available?: boolean | null;
  modernStandbySupported?: boolean | null;
  traditionalS3Supported?: boolean | null;
  source: 'registry' | 'unknown';
}

export const systemHibernate = {
  // 独立超时：休眠开关不能被页面上的电源按钮/内存等其他检测永久拖住。
  get: (signal?: AbortSignal) => invoke<HibernateState>('power.hibernateState', {}, { timeoutMs: 3000, signal }),
};

// ── 手柄反馈：掌机 Aura 灯光 + 物理震动（native 端口自 HC ROGAlly / XInputController）──
export interface LedFeedbackCapabilities {
  /** Source-bound AYA ownership operation; this is not physical charging-lamp verification. */
  oemRestoreAvailable?: boolean;
  oemOwnershipProtocol?: 'legacy-cec' | 'ceii-ram' | '';
  sharedChargeIndicatorDeclared?: boolean;
  ledAvailable: boolean;
  brightnessAvailable: boolean;
  ledEffects: string[];
  ledPresets?: { id: string; label: string }[];
  presetDeclared?: boolean;
  presetImplemented?: boolean;
  presetReason?: string;
  /** 常规效果的副色能力；氛围分区由 ledEffects 单独授予两色。 */
  supportsSecondColor?: boolean;
  /** 总库确认当前灯效速度由固件固定。 */
  lightingFixedSpeed?: boolean;
  secondaryBreathingOnly?: boolean;
  /** 预设仍消费副色（如标志灯／功能键），与普通双色能力分别判断。 */
  presetSupportsSecondColor?: boolean;
  vibrationAvailable: boolean;
  /** Static declaration/current-source snapshot; capability queries never test motors. */
  vibrationDetectionMode?: 'static';
  /** Only an explicit test action can exercise the manual vibration test. */
  vibrationTestRequiresUserAction?: boolean;
  physicalPrimarySlot: number;
  /** 不可用原因（可空），供 UI 直显与支持反馈。 */
  ledReason?: string;
  vibrationReason?: string;
  vibrationBackend?: string;
  /** 机型库（HC DeviceCapabilities）是否授予灯光能力；仅 ROG 等已实现后端机型可见面板。 */
  familySupportsLighting?: boolean;
  /** YMCC 是否已实现该机型的灯光后端（当前仅 ROG Aura 端口）。 */
  lightingBackendImplemented?: boolean;
  /** SMBIOS 解析出的机型库 familyId（machine.identity 单源）。 */
  machineFamily?: string;
  ledDiagnostics?: {
    controlOpen: boolean;
    auraFeatureLen: number;
    familyCapable: boolean;
    familySupportsLighting?: boolean;
    backendImplemented?: boolean;
    identityMatched: boolean;
    productId: number;
    featureLen: number;
    suppressed: boolean;
  };
  vibrationDiagnostics?: {
    connectedMask: number;
    admittedMask: number;
    sourceLocked: boolean;
    primarySlot: number;
  };
}
export interface LedApplyResult {
  note?: string;
  ownershipRequestCompleted?: boolean;
  ownershipReadbackAvailable?: boolean;
  ok: boolean;
  reason?: string;
  applied?: string;
  effectApplied?: boolean;
  brightnessApplied?: boolean;
  mode?: string;
  /** Backend request receipt is not proof that physical LEDs were observed. */
  physicalEffectVerified?: boolean;
}
export interface VibrateResult {
  ok: boolean;
  reason?: string;
  slot?: number;
  strength?: number;
  rc?: number;
}

export const gamepadFeedback = {
  capabilities: (permit: NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>) =>
    invoke<LedFeedbackCapabilities>('gamepad.feedbackCapabilities', { ...permit.wire, requestSource: 'feedback-card' }, { timeoutMs: 2000 }).then(value => {
    if (BUG_REPORTING_AVAILABLE && (!value || typeof value.ledAvailable !== 'boolean' || typeof value.vibrationAvailable !== 'boolean' || !Array.isArray(value.ledEffects))) captureBug('capability.input-contract-invalid');
    return value;
  }),
  setLed: (args: { ownership?: 'ymcc' | 'oem'; enabled?: boolean; mode?: string; presetId?: string; color?: string; color2?: string; speed?: number; brightness?: number }, power: { powerScope: SharedPowerWriteScope; powerPublicationRevision: number }) =>
    // native 侧非 ROG 后端经 YeManLightSetter 子进程直驱 HC：dll 加载 + SHA-256
    // 校验 + IsReady 轮询（≤15s）+ HC Open（≥2.4s），native 等待上限 30s。原 3s
    // 会在成功前抢先超时，故对齐为 35s（略高于 native 上限）。
    invoke<LedApplyResult>('gamepad.setLed', { ...args, requestSource: 'feedback-card', ...power }, { timeoutMs: 35000 }),
  vibrate: (strength: number, power: { powerScope: SharedPowerWriteScope; powerPublicationRevision: number }, signal?: AbortSignal) =>
    invoke<VibrateResult>('gamepad.vibrate', { strength, feedbackSource: 'manual-test', ...power }, { timeoutMs: 3000, signal }),
};

/**
 * FAN-927 §5：native 侧 Fan 活动记录的只读快照。
 *
 * `active`       = **本次运行**已确认的活动控制意图（native 观察到成功的 enable/preset）。
 * `recoverable`  = 崩溃前仍有效、且当前设备/包代/系统启动均可匹配的记录（§5.2 的窄例外）。
 * `curve`        = 记录中的曲线（渲染器重建后据此重接，不重新编辑用户曲线）。
 */
export interface FanActivitySnapshot {
  schemaVersion: number;
  active: boolean;
  recoverable: boolean;
  revision: number;
  curve: Array<{ tempC: number; dutyPercent: number }>;
  deviceClass?: string;
  packageId?: string;
}

export const app = {
  exit: (code = 0) => invoke<boolean>('app.exit', { code }),
  dataDir: (timeoutMs?: number) => invoke<string>('app.dataDir', {}, { timeoutMs }),
  // The mutable Fan Host session capability must not follow the configurable
  // window-title data directory. Native emergency/sleep/exit cleanup and the
  // renderer therefore share this stable per-user location.
  // Immutable native startup capability; never enabled through settings or UI.
  aiFanMockSession: () => invoke<unknown>('app.aiFanMockSession', {}, { timeoutMs: 5000 }),
  aiCpuIsolatedSession: () => invoke<unknown>('app.aiCpuIsolatedSession'),
  aiFanMockAcceptRequest: (request: object) => invoke<boolean>('app.aiFanMockAcceptRequest', request, { timeoutMs: 5000 }),
  fanStateDir: () => invoke<string>('app.fanStateDir', {}, { timeoutMs: 5000 }),
  prepareFormalFanSession: (token: string | undefined, options: BootPreferenceWrite & {
    powerScope?: SharedPowerWriteScope; powerPublicationRevision?: number;
  } = {}) => {
    const submitted = captureBootPreferenceWrite(options);
    return invoke<string>('app.prepareFormalFanSession', {
      ...(token !== undefined ? { token } : {}),
      ...(submitted.bootContext ? { origin: submitted.origin, bootContext: submitted.bootContext } : {}),
      ...(options.powerScope ? { powerScope: options.powerScope } : {}),
      ...(options.powerPublicationRevision !== undefined ? { powerPublicationRevision: options.powerPublicationRevision } : {}),
    }, { timeoutMs: 5000 });
  },
  // FAN-927 §5：native 侧的当前 run 责任 / Fan 活动记录只读快照。渲染器重建后本地
  // JS 状态为空，只有 native 仍知道"本次运行是否已确认活动控制意图"以及崩溃前仍有效的记录。
  fanActivity: () => invoke<FanActivitySnapshot>('app.fanActivity', {}, { timeoutMs: 5000 }),
  exeDir: (timeoutMs?: number, signal?: AbortSignal) => invoke<string>('app.exeDir', {}, { timeoutMs, signal }),
  pid: (timeoutMs?: number, signal?: AbortSignal) => invoke<number>('app.pid', {}, { timeoutMs, signal }),
  // Native resolves the sibling PowerControl directory once at process start.
  // Frontend modules must use that exact value for unified settings writes.
  powerControlDir: (timeoutMs?: number) => invoke<string>('app.powerControlDir', {}, { timeoutMs }),
  // 导出 native 输入捕获日志到桌面（2026-09-09）。
  exportInputCaptureLog: (permit: NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>) =>
    invoke<DomainLogResult>('logs.exportInputCapture', permit.wire, { timeoutMs: 8000 }),
  clearInputCaptureLog: (permit: NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>) =>
    invoke<DomainLogResult & { files?: { name: string; state: string; error: string }[] }>(
      'logs.clearInputCapture', permit.wire, { timeoutMs: 8000 }),
};

export const paths = {
  desktop: () => invoke<string>('path.desktop'),
  localAppDataEnvironment: () => invoke<string | null>('env.get', { name: 'LOCALAPPDATA' }),
};

// ── 日志域（2026-09-09）：陀螺仪 / 虚拟手柄 独立域日志的清理/导出（设置页新增）──
export interface DomainLogResult {
  ok: boolean;
  reason?: string;
  path?: string;
  deleted?: number;
}
export type DomainLogDomain = 'gyro' | 'virtual';
export interface DomainLogEnabledState {
  gyro: boolean;
  virtual: boolean;
}
export const domainLogs = {
  clear: (domain: DomainLogDomain, permit: NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>) =>
    invoke<DomainLogResult>('logs.domainClear', { domain, ...permit.wire }, { timeoutMs: 8000 }),
  export: (domain: DomainLogDomain, permit: NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>) =>
    invoke<DomainLogResult>('logs.domainExport', { domain, ...permit.wire }, { timeoutMs: 8000 }),
  async getEnabled(): Promise<DomainLogEnabledState> {
    const state = await invoke<Partial<DomainLogEnabledState> & { ok?: boolean; reason?: string }>('logs.domainGetEnabled');
    if ((state?.ok !== undefined && state.ok !== true) || state?.reason !== undefined ||
        typeof state?.virtual !== 'boolean' || state.gyro !== state.virtual ||
        ['enabled', 'path', 'gateRetirementV1', 'settingsLockTimeoutV1', 'appliedOrdinalV1', 'runtimeApplied', 'gateRefusalV1', 'gateAdmissionV1', 'hostFlagIssueV1'].some(key => key in state))
      throw new Error('高频日志状态暂未确认，请稍后刷新');
    return { gyro: state.gyro, virtual: state.virtual };
  },
  async setEnabled(domain: DomainLogDomain, enabled: boolean): Promise<DomainLogEnabledState> {
    const permit = captureSharedPowerPublicationPermit();
    const expired = '电源许可未确认，高频日志开关未更改。请稍后刷新状态再试。';
    if (!permit?.current()) throw new Error(expired);
    const state = await invoke<Partial<DomainLogEnabledState> & {
      ok?: boolean; reason?: string; runtimeApplied?: boolean; appliedOrdinalV1?: number;
      gateRefusalV1?: unknown; gateAdmissionV1?: unknown; gateRetirementV1?: unknown; hostFlagIssueV1?: unknown;
    }>('logs.domainSetEnabled', { domain, enabled, ...permit.wire });
    if (state?.ok === false && state.reason === 'power-transition' &&
        state.gateRefusalV1 === 'retired-before-write' && Object.keys(state).length === 4 &&
        typeof state.gateRetirementV1 === 'string' && ['missing-binding', 'snapshot-unavailable',
          'scope-changed', 'publication-changed', 'revoked'].includes(state.gateRetirementV1))
      throw new Error(expired);
    // The two domain names address one gate. A partial or contradictory
    // reply must not be returned as a successful write or retried here.
    if (state && typeof state === 'object' && ('enabled' in state || 'path' in state || 'gateRetirementV1' in state || 'settingsLockTimeoutV1' in state))
      throw new Error('日志设置未能确认保存，请刷新检查当前开关状态');
    const ordinal = state?.appliedOrdinalV1;
    const issue = state?.hostFlagIssueV1;
    if (state?.ok === false && state.reason === 'power-transition' &&
        state.gyro === undefined && state.virtual === undefined && state.runtimeApplied === undefined &&
        ordinal === undefined && issue === undefined) throw new Error(expired);
    if (state?.ok !== true || state.reason !== undefined ||
        typeof state.gyro !== 'boolean' || state.gyro !== enabled || state.virtual !== enabled ||
        state.gateRefusalV1 !== undefined || state.gateAdmissionV1 !== undefined ||
        (state.runtimeApplied !== undefined && state.runtimeApplied !== true) ||
        (ordinal !== undefined && (!Number.isSafeInteger(ordinal) || ordinal < 1)) ||
        (issue !== undefined && issue !== 'fan' && issue !== 'input' && issue !== 'both')) {
      throw new Error('日志设置未能确认保存，请刷新检查当前开关状态');
    }
    return { gyro: state.gyro, virtual: state.virtual };
  },
};

export const os = {
  isDarkMode: () => invoke<boolean>('os.isDarkMode'),
  version: () => invoke<string>('os.version'),
  hostname: () => invoke<string>('os.hostname'),
  username: () => invoke<string>('os.username'),
  platform: () => invoke<string>('os.platform'),
  arch: () => invoke<string>('os.arch'),
  theme: () => invoke<any>('os.theme'),
};

export const dialog = {
  confirm: (title: string, message: string) =>
    invoke<boolean>('dialog.confirm', { title, message }),
  message: (title: string, message: string, type = 'info') =>
    invoke<boolean>('dialog.message', { title, message, type }),
  openFile: (filters?: { name: string; extensions: string[] }[], signal?: AbortSignal,
    power?: { powerScope: SharedPowerWriteScope; powerPublicationRevision: number }) =>
    invoke<string | null>('dialog.openFile', { filters, ...power }, { signal }),
  openFolder: (signal?: AbortSignal, power?: { powerScope: SharedPowerWriteScope; powerPublicationRevision: number }) =>
    invoke<string | null>('dialog.openFolder', power ?? {}, { signal }),
};

export interface MusicState {
  enabled: boolean;
  folder: string;
  baseUrl: string;
  reloadRecommended: boolean;
  volume: number;
  mode: 'sequential' | 'random';
}

export type MusicWritePower = { powerScope: SharedPowerWriteScope; powerPublicationRevision: number };
export const music = {
  get: (power?: MusicWritePower, signal?: AbortSignal) => invoke<MusicState>('music.get', power ?? {}, { timeoutMs: 5000, signal }),
  setFolder: (folder: string, power: MusicWritePower, signal?: AbortSignal) => invoke<MusicState>('music.setFolder', { folder, ...power }, { timeoutMs: 5000, signal }),
  clearFolder: (power: MusicWritePower) => invoke<MusicState>('music.clearFolder', power),
  // 音量独立落盘到 native 配置（与 folder 同文件），部署清 WebView2 缓存不丢
  setVolume: (volume: number, power: MusicWritePower) => invoke<{ volume: number }>('music.setVolume', { volume, ...power }),
  setMode: (mode: 'sequential' | 'random', power: MusicWritePower) => invoke<{ mode: 'sequential' | 'random' }>('music.setMode', { mode, ...power }),
};

export const windowApi = {
  focusGameValue: (session: string, pid: number, created: string) =>
    invoke<boolean>('window.focusGameValue', { session, pid, created }, { timeoutMs: 2000 }),
  prepareTaskViewTouch: (evidence: ScopedWindowActionEvidence) =>
    invoke<{ touchTicket?: number; requestedAtUnixMs?: number; reason?: string }>('window.touchTaskViewButton',
      { ...evidence, prepareTouch: true }, { timeoutMs: 1000 }),
  // A one-contact OS tap on this window only. Delivery is not Task View success.
  touchTaskViewButton: (request: ScopedWindowActionEvidence & { touchTicket: number; touchBudgetMs: number; x: number; y: number; viewportWidth: number; viewportHeight: number }) =>
    invoke<{ downAccepted: boolean; upAccepted: boolean; reason: string; win32Error?: number }>('window.touchTaskViewButton', request, { timeoutMs: 1500 }),
  losslessReturnTarget: (target: {pid:number;processCreated:string;path:string}, enabled: boolean) =>
    invoke<{ok:boolean;reason?:string}>('game.losslessReturnTarget', { ...target, enabled }, { timeoutMs: 1500 }),
  async controllerEditorWidth(owner: string, enabled: boolean, scale = 2,
    original?: ReturnType<typeof captureSharedPowerPublicationPermit>) {
    type Receipt = { ok: boolean; active?: boolean; edge?: 'left' | 'right'; width?: number; baseWidth?: number; maxWidth?: number };
    const send = (enable: boolean, power?: NonNullable<typeof original>['wire']) => invoke<Receipt>(
      'window.controllerEditorWidth', { owner, enabled: enable, scale, ...power }, { timeoutMs: 3000 });
    if (!enabled) return send(false);
    const permit = original === undefined ? captureSharedPowerPublicationPermit() : original;
    if (!permit?.current()) return { ok: false } as Receipt;
    try {
      const receipt = await send(true, permit.wire);
      if (permit.current()) return receipt;
      if (receipt.ok) await send(false).catch(() => undefined);
      return { ok: false } as Receipt;
    } catch (error) {
      // No reply does not prove that the Native layout never committed.
      await send(false).catch(() => undefined);
      throw error;
    }
  },
  startDrag: () => invoke<boolean>('window.startDrag'),
  startResize: (edge: string) => invoke<boolean>('window.startResize', { edge }),
  minimize: (power?: { powerScope: SharedPowerWriteScope; powerPublicationRevision: number }) =>
    invoke<boolean>('window.minimize', power),
  minimizeWithEvidence: (evidence: TaskViewHandoverEvidence, signal?: AbortSignal) =>
    invoke<boolean>('window.minimize', evidence, { timeoutMs: 1500, signal }),
  maximize: () => invoke<boolean>('window.maximize'),
  show: (power?: { powerScope: SharedPowerWriteScope; powerPublicationRevision: number }) =>
    invoke<boolean>('window.show', power),
  showForPageHandoff: (power: { powerScope: SharedPowerWriteScope; powerPublicationRevision: number }) =>
    invoke<boolean | { accepted: boolean; stableOrdinaryEpoch: string | null }>(
      'window.show', { reportOrdinaryPresentation: true, ...power }),
  getState: (signal?: AbortSignal) => invoke<{ visible: boolean; minimized: boolean; foreground?: boolean; softwareRendering?: boolean }>('window.getState', {}, { signal }),
  /** 主窗口左上角屏幕坐标（GetWindowRect.left/top）。 */
  position: () => invoke<{ x: number; y: number }>('window.position'),
  /** 将主窗口移动到屏幕坐标 (x, y)，不改尺寸与 Z 序。 */
  setPosition: (x: number, y: number) => invoke<boolean>('window.setPosition', { x, y }),
  /** 将主窗口在当前显示器工作区内居中。 */
  center: () => invoke<boolean>('window.center'),
  /** 将主窗口对齐到当前显示器工作区左侧/右侧（垂直居中，native 物理像素计算，与 center 同源）。 */
  async place(side: 'left' | 'right', permit: NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>) {
    if (!permit.current()) return false;
    const placed = await invoke<boolean>('window.place', { side, ...permit.wire });
    return permit.current() && placed;
  },
  setTitle: (title: string) => invoke<boolean>('window.setTitle', { title }),
  /** Create a real top-level child window owned by the YMCC shell. */
  createChild: (options: { title: string; width: number; height: number; url: string } & Partial<NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>['wire']>) =>
    invoke<number>('window.createChild', options, { timeoutMs: 5000 }),
  closeChild: (id: number) => invoke<boolean>('window.closeChild', { id }, { timeoutMs: 3000 }),
  listChildren: () => invoke<number[]>('window.listChildren', {}, { timeoutMs: 3000 }),
};

export interface DisplayMode {
  id: string;
  width: number;
  height: number;
  refresh: number;
  orientation: number;
}

export type DisplayTopology = 'internal' | 'external' | 'clone' | 'extend';
export type DisplayPreferenceField = 'resolution' | 'hz';
export interface DisplayModeResult extends DisplayMode {
  ok?: boolean; changed?: boolean; reason?: string;
  preferenceSaved?: boolean; preferenceReason?: string;
}

function captureDisplayWrite() {
  const origin = getSharedPowerLifecycle();
  const powerScope = sharedPowerWriteScope(origin), key = sharedPowerOperationKey(origin), publicationRevision = origin?.publicationRevision;
  const expired = () => new Error('电源状态已变化，未确认显示模式切换');
  const check = () => {
    const current = getSharedPowerLifecycle();
    if (!key || current?.known !== true || current.scopeReadbackPending || sharedPowerOperationKey(current) !== key || current.publicationRevision !== publicationRevision) throw expired();
  };
  if (!powerScope || publicationRevision === undefined || !Number.isSafeInteger(publicationRevision) || publicationRevision < 0) throw expired();
  check();
  const confirm = async () => {
    const accept = beginSharedPowerLifecycleReadback({ confirmReady: true });
    const fact = await invoke<SharedPowerLifecycleSnapshot>('power.lifecycle', {}, { timeoutMs: 3000 });
    accept(fact);
    check();
    if (fact?.known !== true || !isSharedPowerLifecycleAdmitted(fact) || fact.generation !== powerScope[0] ||
        fact.suspendSerial !== powerScope[1] || fact.observedNotificationSequence !== powerScope[2] ||
        fact.publicationRevision !== publicationRevision) throw expired();
  };
  return { powerScope, publicationRevision, expired, check, confirm };
}

export const display = {
  getModes: async () => {
    const origin = getSharedPowerLifecycle();
    const key = sharedPowerOperationKey(origin), powerScope = sharedPowerWriteScope(origin);
    const powerPublicationRevision = origin?.publicationRevision;
    const powerCurrent = () => {
      const live = getSharedPowerLifecycle();
      return !!key && live?.known === true && !live.scopeReadbackPending &&
        sharedPowerOperationKey(live) === key && live.publicationRevision === powerPublicationRevision;
    };
    const expired = () => new Error('电源状态已变化，未确认显示模式列表');
    if (!powerScope || powerPublicationRevision === undefined || !Number.isSafeInteger(powerPublicationRevision) || powerPublicationRevision < 0 || !powerCurrent()) throw expired();
    const result = await invoke<{ current: string; modes: DisplayMode[]; known?: boolean }>(
      'display.getModes', { powerScope, powerPublicationRevision });
    if (!powerCurrent()) throw expired();
    const accept = beginSharedPowerLifecycleReadback({ confirmReady: true });
    const fact = await invoke<SharedPowerLifecycleSnapshot>('power.lifecycle', {}, { timeoutMs: 3000 });
    accept(fact);
    if (!powerCurrent() || fact?.known !== true || !isSharedPowerLifecycleAdmitted(fact) ||
        fact.generation !== powerScope[0] || fact.suspendSerial !== powerScope[1] ||
        fact.observedNotificationSequence !== powerScope[2] || fact.publicationRevision !== powerPublicationRevision) throw expired();
    return { ...result, powerCurrent, powerPublicationRevision };
  },
  setMode: async (mode: DisplayMode, options: BootPreferenceWrite & { fields?: readonly DisplayPreferenceField[]; keepResolution?: boolean; modesPublicationRevision?: number } = {}) => {
    const submitted = captureBootPreferenceWrite(options);
    const write = captureDisplayWrite();
    if (options.modesPublicationRevision !== undefined && options.modesPublicationRevision !== write.publicationRevision) throw write.expired();
    const reply = await invoke<DisplayModeResult>('display.setMode', {
      ...mode, ...(submitted.origin ? { origin: submitted.origin } : {}), ...(options.fields ? { preferenceFields: [...options.fields] } : {}),
      ...(options.keepResolution ? { keepResolution: true } : {}),
      powerPublicationRevision: write.publicationRevision,
      ...(submitted.bootContext === undefined ? {} : { bootContext: submitted.bootContext }),
      powerScope: write.powerScope,
    });
    write.check();
    if (reply.ok === true) await write.confirm();
    return reply;
  },
  setTopology: async (topology: DisplayTopology) => {
    const write = captureDisplayWrite();
    if (write.publicationRevision === undefined) throw write.expired();
    const reply = await invoke<boolean>('display.setTopology', {
      topology, powerScope: write.powerScope, powerPublicationRevision: write.publicationRevision,
    });
    write.check();
    if (reply === true) await write.confirm();
    return reply;
  },
  setScale: async (percent: number) => {
    const write = captureDisplayWrite();
    if (write.publicationRevision === undefined) throw write.expired();
    const reply = await invoke<boolean>('display.setScale', {
      percent, powerScope: write.powerScope, powerPublicationRevision: write.publicationRevision,
    });
    write.check();
    if (reply === true) await write.confirm();
    return reply === true;
  },
};

export interface GamepadBrightnessState {
  ok: boolean;
  value?: number;
  mode?: 'ac' | 'dc';
  reason?: string;
  planValueSaved?: boolean; preferenceSaved?: boolean;
}

// 任务栏常驻（与 native/main.cpp 的 ipc_on("tray.*") 对应）
// resident=true  → 显示任务栏按钮（并移除托盘）；false → 仅托盘（默认）
export const tray = {
  setResident: (resident: boolean, power?: {powerScope: SharedPowerWriteScope; powerPublicationRevision: number}) =>
    invoke<boolean>('tray.setResident', { resident, ...power }),
  setTooltip: (tip: string) => invoke<boolean>('tray.setTooltip', { tip }),
};

export interface NativeProcessInstance {
  pid: number;
  name: string;
  path: string;
  processCreated: string;
}
export interface NativeProcessObservation {
  known: boolean;
  processes: NativeProcessInstance[];
  error?: number;
  generation?: string;
  observedAt?: string;
  powerRetired?: true;
}
export const proc = {
  identities: (names: string[], signal?: AbortSignal) => invoke<NativeProcessObservation>('proc.identities', { names }, { timeoutMs: 5000, signal }),
  running: (names: string[]) => invoke<Record<string, boolean>>('proc.running', { names }),
  findExact: (path: string) => invoke<{ found: boolean; pid: number }>('proc.findExact', { path }, { timeoutMs: 5000 }),
  terminateTree: (pid: number, timeoutMs?: number) => invoke<{ ok: boolean; attempted: number; terminated: number }>('process.terminateTree', { pid }, { timeoutMs }),
  terminateExact: (pid: number, processCreated: string, path: string, timeoutMs?: number) => invoke<{
    ok: boolean;
    matched: boolean;
    exited: boolean;
    reason?: string;
  }>('process.terminateExact', { pid, processCreated, path }, { timeoutMs }),
  identity: (pid: number, timeoutMs?: number, exitOf?: string, signal?: AbortSignal) => invoke<{
    valid: boolean;
    pid: number;
    processCreated?: string;
    path?: string;
    exitOf?: string;
    exitConfirmed?: boolean;
    powerRetired?: true;
  }>('process.identity', exitOf ? { pid, exitOf } : { pid }, { timeoutMs, signal }),
};

export interface HttpResponse {
  status: number;
  headers: string;
  body: string;
  /** Fan-only native body receipt; absent on older native or other HTTP callers. */
  bodyComplete?: boolean;
}

export const http = {
  request: (
    url: string,
    options: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number; powerScope?: SharedPowerWriteScope; powerPublicationRevision?: number; signal?: AbortSignal } = {},
  ) => {
    // Fan Host calls use explicit short deadlines so a dead loopback listener
    // cannot occupy the IPC queue during exit; other callers retain 30s.
    const requested = options.timeoutMs ?? 30000;
    const timeoutMs = Number.isFinite(requested) ? Math.max(250, Math.min(120000, Math.round(requested))) : 30000;
    const { timeoutMs: _ignored, signal, ...requestOptions } = options;
    return invoke<HttpResponse>(
      'http.request',
      { url, ...requestOptions, timeoutMs },
      { timeoutMs: timeoutMs + 1000, signal },
    );
  },
};

// Installation metadata only; never a current account/process or write lease.
export const steamInformation = {
  installationRoots: createSteamInstallationReader((command, args, options) => invoke<unknown>(command, args, options)),
};

export const registry = {
  read: (root: string, path: string, name: string, signal?: AbortSignal) =>
    invoke<any>('registry.read', { root, path, name }, signal ? { signal } : undefined),
  write: (root: string, path: string, name: string, value: any) =>
    invoke<boolean>('registry.write', { root, path, name, value }),
  readGameBarController: (powerScope: SharedPowerWriteScope, powerPublicationRevision: number) =>
    invoke<unknown>('registry.gameBarController.read', { powerScope, powerPublicationRevision }),
  writeGameBarController: (enabled: boolean, powerScope: SharedPowerWriteScope, powerPublicationRevision: number) =>
    invoke<boolean>('registry.gameBarController.write', { enabled, powerScope, powerPublicationRevision }),
  writePowerBatch: (
    scheme: string,
    subGroup: string,
    valueName: 'ACSettingIndex' | 'DCSettingIndex',
    entries: Array<{ setting: string; value: number }>,
    powerScope?: SharedPowerWriteScope,
    powerPublicationRevision?: number,
    verifyPowerReadback = false,
    cpuLatencyHints = false,
  ) => invoke<{ ok: boolean; written: number; verified?: boolean; cpuPolicyBatchId?: number; latencyStatus?: string; failed: Array<{ setting: string; code: number }> }>(
    'registry.writePowerBatch',
    { scheme, subGroup, valueName, entries, ...(powerScope ? { powerScope } : {}),
      ...(powerPublicationRevision === undefined ? {} : { powerPublicationRevision }),
      ...(verifyPowerReadback ? { verifyPowerReadback } : {}),
      ...(cpuLatencyHints ? { cpuLatencyHints } : {}) },
  ),
  exists: (root: string, path: string) => invoke<boolean>('registry.exists', { root, path }),
};
