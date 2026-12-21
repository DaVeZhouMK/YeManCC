import { invoke } from './ipc';
import type { SharedPowerWriteScope } from './powerLifecycleState';
import type { SteamAddonKey } from './yeman';

export interface SteamLinkedFixedRow {
  enabled: boolean;
  token: string | null;
}

export interface SteamLinkedCustomRow extends SteamLinkedFixedRow {
  id: string;
  name: string;
  exe: string;
}

export interface SteamLinkedConfig {
  fixed: Record<SteamAddonKey, SteamLinkedFixedRow>;
  custom: SteamLinkedCustomRow[];
  unreadableCustom?: number;
}

export type SteamLinkedEdit =
  | { op: 'add'; exe: string }
  | { op: 'fixed'; key: SteamAddonKey; enabled: boolean; expected: string }
  | { op: 'toggle'; id: string; enabled: boolean; expected: string }
  | { op: 'delete'; id: string; expected: string };

type SteamLinkedEditResult =
  | { status: 'applied' | 'unchanged'; config: SteamLinkedConfig }
  | { status: 'conflict' | 'unavailable' | 'unconfirmed' };

const object = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const pathKey = (exe: string) => exe.replace(/\//g, '\\').toLowerCase();
const idKey = (id: string) => id.toLowerCase();
const readTimeoutMs = 15_000;

function fixedRow(value: unknown): SteamLinkedFixedRow | undefined {
  const row = object(value);
  if (row && typeof row.enabled === 'boolean' && (row.token === null || text(row.token))) {
    return { enabled: row.enabled, token: typeof row.token === 'string' ? row.token : null };
  }
}

function customRow(value: unknown): SteamLinkedCustomRow | undefined {
  const row = object(value), state = fixedRow(value);
  if (row && state && text(row.id) && text(row.name) && text(row.exe)) {
    return { ...state, id: row.id, name: row.name, exe: row.exe };
  }
}

export async function readSteamLinkedConfig(signal: AbortSignal, afterPowerScope?: SharedPowerWriteScope, afterRequestId?: string): Promise<SteamLinkedConfig | 'pending' | null> {
  const args = afterPowerScope ? { afterPowerScope } : afterRequestId ? { afterRequestId } : {};
  const reply = object(await invoke('steam.links.config.get', args, { signal, timeoutMs: readTimeoutMs }));
  if (!afterPowerScope && afterRequestId && reply?.ok === false && reply.editRequestPending === afterRequestId) return 'pending';
  if (reply?.ok !== true || (afterPowerScope ? reply.editScopeRetired !== true :
    afterRequestId !== undefined && reply.editRequestSettled !== afterRequestId) || !Array.isArray(reply.custom)) return null;
  const fixed = object(reply.fixed);
  const steamscale = fixedRow(fixed?.steamscale), steamcheat = fixedRow(fixed?.steamcheat);
  if (!steamscale || !steamcheat) return null;

  const custom: SteamLinkedCustomRow[] = [], ids = new Set<string>();
  for (const value of reply.custom) {
    const row = customRow(value);
    if (!row || ids.has(idKey(row.id))) return null;
    ids.add(idKey(row.id));
    custom.push(row);
  }
  const count = reply.unreadableCustom;
  if (count !== undefined && (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0 || count > 512)) return null;
  return { fixed: { steamscale, steamcheat }, custom, ...(typeof count === 'number' && count > 0 ? { unreadableCustom: count } : {}) };
}

export async function editSteamLinkedConfig(
  config: SteamLinkedConfig, edit: SteamLinkedEdit, powerScope: SharedPowerWriteScope, signal: AbortSignal, requestId: string,
  powerPublicationRevision?: number,
): Promise<SteamLinkedEditResult> {
  // A renderer timeout would not cancel an edit still queued in Native.
  const reply = object(await invoke('steam.links.config.edit', { ...edit, powerScope, requestId, powerPublicationRevision }, { signal, timeoutMs: readTimeoutMs }));
  const status = reply?.status;
  if (status === 'conflict' || status === 'unavailable' || status === 'unconfirmed') return { status };
  const unconfirmed = { status: 'unconfirmed' } as const;
  if (!reply || (status !== 'applied' && status !== 'unchanged')) return unconfirmed;

  if (edit.op === 'fixed') {
    const row = fixedRow(reply.row);
    if (reply.key !== edit.key || !row || row.token === null || row.enabled !== edit.enabled) return unconfirmed;
    return { status, config: { ...config, fixed: { ...config.fixed, [edit.key]: row } } };
  }
  if (edit.op === 'delete') {
    if (status !== 'applied' || reply.id !== edit.id || reply.row !== null) return unconfirmed;
    return { status, config: { ...config, custom: config.custom.filter(row => row.id !== edit.id) } };
  }

  const row = customRow(reply.row);
  if (!row || row.token === null || reply.id !== row.id) return unconfirmed;
  if (edit.op === 'toggle') {
    const previous = config.custom.find(item => item.id === edit.id);
    if (!previous || row.id !== edit.id || row.exe !== previous.exe || row.enabled !== edit.enabled) return unconfirmed;
    return { status, config: { ...config, custom: config.custom.map(item => item.id === row.id ? row : item) } };
  }

  if (!row.enabled || pathKey(row.exe) !== pathKey(edit.exe)) return unconfirmed;
  // Do not let a mismatched receipt replace another program or create a second identity for the selection.
  if (config.custom.some(item => idKey(item.id) === idKey(row.id)
    ? item.id !== row.id || pathKey(item.exe) !== pathKey(row.exe)
    : pathKey(item.exe) === pathKey(row.exe))) return unconfirmed;
  return { status, config: { ...config, custom: config.custom.some(item => item.id === row.id)
    ? config.custom.map(item => item.id === row.id ? row : item)
    : [...config.custom, row] } };
}
