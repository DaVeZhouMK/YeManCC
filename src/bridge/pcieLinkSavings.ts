import { invoke } from './ipc';
import { captureSharedPowerPublicationPermit, sharedPowerWriteScope, type SharedPowerWriteScope, type SharedPowerLifecycleSnapshot } from './powerLifecycleState';

export type PcieLinkSavingsLevel = 0 | 1 | 2;
interface Receipt {
  ok: boolean;
  level: PcieLinkSavingsLevel;
  ac: number;
  dc: number;
  stage: string;
  code: number;
  applyError?: number;
  reactivated?: boolean;
  rollbackOk?: boolean;
  saved?: boolean;
}

export async function getPcieLinkSavings(
  permit: NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>,
): Promise<Receipt> {
  if (!permit.current()) throw new Error('电源状态未就绪，请稍后重试');
  const result = await invoke<Receipt>('power.pcieSavings', { operation: 'get', ...permit.wire }, { timeoutMs: 8000 });
  if (!permit.current()) throw new Error('电源状态已变化，未确认节能设置');
  return result;
}

export interface PcieWriteAdmission { powerScope: SharedPowerWriteScope; powerPublicationRevision: number }
export function pcieWriteAdmission(state: SharedPowerLifecycleSnapshot | null): PcieWriteAdmission | null {
  const powerScope = sharedPowerWriteScope(state), powerPublicationRevision = state?.publicationRevision;
  return powerScope && state?.known === true && !state.scopeReadbackPending && powerPublicationRevision !== undefined
    ? { powerScope, powerPublicationRevision } : null;
}

export async function setPcieLinkSavings(level: PcieLinkSavingsLevel,
  permit = captureSharedPowerPublicationPermit()): Promise<Receipt> {
  if (!permit?.current()) throw new Error('电源状态未就绪，请稍后重试');
  const result = await invoke<Receipt>('power.pcieSavings', { operation: 'set', level, ...permit.wire }, { timeoutMs: 8000 });
  if (!permit.current()) throw new Error('电源状态已变化，未确认节能设置');
  return result;
}

export async function ensurePcieLinkSavings(admission: PcieWriteAdmission): Promise<'applied' | 'admission-rejected'> {
  const result = await invoke<Receipt>('power.pcieSavings', { operation: 'ensure', ...admission }, { timeoutMs: 8000 });
  if (result.ok === false && result.stage === 'power-admission-before-write') return 'admission-rejected';
  if (!result.ok || result.applyError || result.ac !== result.level || result.dc !== result.level)
    throw new Error(`PCIe power savings: ${result.stage} (${result.code || result.applyError || 0}; AC=${result.ac}, DC=${result.dc})`);
  return 'applied';
}
