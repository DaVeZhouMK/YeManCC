import { invoke } from './ipc';
import { captureBug } from '../bug-report/client';
import { BUG_REPORTING_AVAILABLE } from '../bug-report/availability';
import { reportFrontendError } from '@/robust/frontendDiagnostics';
import type { DropdownOption } from '@/components/Dropdown.vue';
import { captureBootPreferenceWrite, type BootPreferenceWrite } from './bootModeGlobalPreferences';
import { confirmSharedPowerPublication, getSharedPowerLifecycle, sharedPowerOperationKey, sharedPowerWriteScope, type SharedPowerWriteScope } from './powerLifecycleState';
interface BatteryChargePublication {powerScope: SharedPowerWriteScope; powerPublicationRevision: number}
export function captureBatteryChargePublication(power = getSharedPowerLifecycle()): {key: string; stamp: BatteryChargePublication} | null {
  if(power?.known!==true||power.scopeReadbackPending)return null;
  const key=sharedPowerOperationKey(power),powerScope=sharedPowerWriteScope(power),powerPublicationRevision=power.publicationRevision;
  return key&&powerScope&&powerPublicationRevision!==undefined&&Number.isSafeInteger(powerPublicationRevision)&&powerPublicationRevision>=0
    ? {key,stamp:{powerScope,powerPublicationRevision}} : null;
}
export interface BatteryChargeState {
  schema: 1; ok: boolean; supported: boolean; batteryPresent: boolean;
  model: string; family: string; kind: string; choices: number[];
  currentLimit: number | null; requestedLimit: number | null; managed: boolean;
  verification: string; fence: string; reason: string;
  /** Unified boot preference save; independent of the device operation's ok. */
  preferenceSaved?: boolean; preferenceReason?: string;
}
const percent = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 100;
export function parseBatteryChargeState(value: unknown): BatteryChargeState {
  if (!value || typeof value !== 'object') throw new Error('充电状态格式异常');
  const v = value as Record<string, unknown>;
  if (v.schema !== 1 || ['ok', 'supported', 'batteryPresent', 'managed'].some(k => typeof v[k] !== 'boolean') ||
      ['model', 'family', 'kind', 'verification', 'fence', 'reason'].some(k => typeof v[k] !== 'string') ||
      !Array.isArray(v.choices) || v.choices.length > 21 || v.choices.some(n => !percent(n)) ||
      new Set(v.choices).size !== v.choices.length ||
      (v.currentLimit !== null && !percent(v.currentLimit)) || (v.requestedLimit !== null && !percent(v.requestedLimit)) ||
      (v.supported && (v.choices.length === 0 || !/^[A-Fa-f0-9]{64}$/.test(String(v.fence)))) ||
      (v.preferenceSaved !== undefined && typeof v.preferenceSaved !== 'boolean') ||
      (v.preferenceReason !== undefined && typeof v.preferenceReason !== 'string')) throw new Error('充电状态未能确认，请重新读取');
  if (v.kind === 'firmware-fixed' && v.choices.some(n => n !== 80 && n !== 100)) throw new Error('养护模式档位异常');
  return v as unknown as BatteryChargeState;
}
export function batteryChargeOptions(state: BatteryChargeState): DropdownOption[] {
  const options: DropdownOption[] = state.choices.filter(value => value >= 50).map(value => ({ value, label: `${value}%` }));
  if (state.currentLimit !== null && !options.some(option => option.value === state.currentLimit)) options.unshift({value: state.currentLimit, label: `${state.currentLimit}%（当前设备值）`, disabled: true});
  return options;
}
export function batteryChargeStatus(state: BatteryChargeState): string {
  if (!state.supported && state.model && !state.batteryPresent) return '不支持（未检测到内置电池）';
  if (state.family === 'OneXPlayer X2 Mini Pro') {
    if (!state.supported && state.verification === 'probe-observe' && state.currentLimit !== null)
      return `候选读数 ${state.currentLimit}%。请用原厂工具调整一次上限，退出原厂工具后重新进入此页`;
    if (state.ok && state.supported && state.verification === 'probe-readback' && state.currentLimit !== null)
      return `当前：${state.currentLimit}%，首次请选择不同档位并手动应用`;
    if (!state.ok && state.reason === '当前 EC 或 BIOS 版本尚未通过充电接口校验') return '当前固件组合尚未验证';
    if (!state.ok && ['充电上限读数不在支持的档位内', '充电上限读数不稳定，请重新读取', 'EC 充电阈值未知'].includes(state.reason)) return '充电上限读数异常，已停止设置';
  }
  if (state.family === 'MSI Claw' && state.kind === 'firmware-percent') {
    if (state.ok && state.supported && state.currentLimit === null && state.verification === 'unknown')
      return state.managed && state.requestedLimit !== null
        ? '当前：未确认，请手动应用所选档位'
        : '当前上限未知，可手动选择后应用';
    if (!state.supported && state.verification !== 'unconfirmed' && state.reason === '未找到厂商接口：MSI_ACPI')
      return '未找到微星充电接口，请检查 MSI_ACPI 驱动';
    if (!state.ok && state.verification !== 'unconfirmed' && state.reason === 'MSI 充电阈值未知')
      return '微星充电读数异常，已停止设置';
  }
  if (!state.supported && state.kind === 'unsupported' && state.model) return '此设备暂不支持充电上限';
  if (!state.supported && state.family === 'Valve Steam Deck' && state.kind === 'firmware-percent') {
    if (state.reason === 'Steam Deck 06 仅支持 Jupiter F7A0119/F7A0120') return state.reason;
    if (/^Steam Deck 充电上限读数异常 \(0x[0-9A-F]{2}\)$/.test(state.reason)) return state.reason;
    if (state.reason.startsWith('此 Steam Deck 板号或固件尚未适配')) return '当前板号或固件暂不支持充电上限';
  }
  if (!state.ok || !state.supported) return state.verification === 'unconfirmed' ? '当前设置未确认' : '当前不可用';
  if (state.family === 'Valve Steam Deck' && state.kind === 'firmware-percent' &&
      state.currentLimit === null && state.verification === 'unknown') return '当前上限未知，可手动选择后应用';
  if (state.kind === 'software-bypass-threshold') return state.managed && state.verification === 'software-active'
    ? `当前目标：${state.requestedLimit}%` : '当前：100%';
  if (state.verification === 'acknowledged') return `当前设置：${state.requestedLimit}%（已接受）`;
  if (state.currentLimit !== null) return `当前：${state.currentLimit}%`;
  if (state.verification === 'unknown' && state.managed && state.requestedLimit !== null) return '当前：未确认';
  return '当前上限未知';
}
const request = async (operation: string, args: Record<string, unknown> = {}, signal?: AbortSignal) => {
  try {
    const raw = await invoke<unknown>(`battery.charge.${operation}`, args, { timeoutMs: 35000, signal });
    let parsed: BatteryChargeState;
    try { parsed = parseBatteryChargeState(raw); }
    catch (error) { if (BUG_REPORTING_AVAILABLE && !signal?.aborted) captureBug('capability.charge-contract-invalid'); throw error; }
    if (BUG_REPORTING_AVAILABLE && !signal?.aborted && operation !== 'get' && parsed.supported && !parsed.ok && parsed.verification === 'failed') captureBug('capability.charge-adapter-failed', { model: parsed.model });
    return parsed;
  }
  catch (error) {
    // Retain evidence even when an old/missing native command never reaches BatteryHost.
    if (!signal?.aborted) {
      try { reportFrontendError(`battery-charge.${operation}`, error); } catch { /* Logging cannot mask the request failure. */ }
    }
    throw error;
  }
};
const preferenceArgs = (options: BootPreferenceWrite) => {
  const submitted = captureBootPreferenceWrite(options);
  return { ...(submitted.origin ? { origin: submitted.origin } : {}),
    ...(submitted.bootContext === undefined ? {} : { bootContext: submitted.bootContext }) };
};
export type BatteryChargeReadSource = 'settings-edge' | 'settings-poll' | 'settings-retry' | 'boot-capture' | 'boot-preflight';
export class BatteryChargeReadRetired extends Error {
  constructor(readonly publication: number) {
    super('电源状态已变化，旧充电读取未发布');
  }
}
export const batteryCharge = {
  get: async (signal?: AbortSignal, readSource?: BatteryChargeReadSource) => {
    const original = captureBatteryChargePublication();
    if (!original) throw new Error('电源状态尚未就绪，暂不能读取充电状态');
    const state = await request('get', { ...original.stamp, ...(readSource ? { readSource } : {}) }, signal);
    const current = () => {
      const live = captureBatteryChargePublication();
      return !signal?.aborted && live?.key === original.key &&
        live.stamp.powerPublicationRevision === original.stamp.powerPublicationRevision;
    };
    if (!await confirmSharedPowerPublication({ wire: original.stamp, current }, signal) || !current()) {
      throw new BatteryChargeReadRetired(original.stamp.powerPublicationRevision);
    }
    return state;
  },
  refresh: (origin: BatteryChargePublication) => request('refresh', { ...origin }),
  set: (fence: string, target: number, options: BootPreferenceWrite = {}, origin?: BatteryChargePublication) => request('set', { fence, target, ...preferenceArgs(options), ...origin }),
  release: (options: BootPreferenceWrite = {}, origin?: BatteryChargePublication) => request('release', { ...preferenceArgs(options), ...origin }),
};
