import { invoke } from './ipc';
import { captureSharedPowerPublicationPermit } from './powerLifecycleState';

export interface GameRulesSnapshot {
  blacklist: string[];
  whitelist: string[];
}

export type GameRuleList = 'blacklist' | 'whitelist';

type GameRuleEditResult = { status: 'changed' | 'unchanged' | 'conflict'; snapshot: GameRulesSnapshot };

const LITERAL_RULE_PREFIX = '@exe:';
function validLiteralRuleName(value: string): boolean {
  return value.endsWith('.exe.exe') && value.length >= 8 &&
    !value.startsWith(' ') && !value.endsWith(' ') &&
    !/[\u0000-\u001f\\/:*?\[\]<>|#"]/.test(value);
}

export function gameRuleNameFromPath(path: string): string {
  const input = String(path || '').trim().toLowerCase();
  if (input.startsWith('@exe') && input.includes(':')) {
    if (!input.startsWith(LITERAL_RULE_PREFIX) || !validLiteralRuleName(input.slice(LITERAL_RULE_PREFIX.length)))
      throw new Error('进程规则格式未知或无效，已保留原名单');
    return input;
  }
  const file = input.split(/[\\/]/).pop() || '';
  if (validLiteralRuleName(file)) return LITERAL_RULE_PREFIX + file;
  return file.endsWith('.exe') ? file.slice(0, -4) : file;
}

function normalizeSnapshot(raw: Partial<GameRulesSnapshot> | null | undefined): GameRulesSnapshot {
  const list = (value: unknown): string[] => {
    if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) throw new Error('名单状态尚未确认');
    const out: string[] = [];
    for (const item of value) {
      const normalized = gameRuleNameFromPath(String(item));
      if (normalized && !out.includes(normalized)) out.push(normalized);
    }
    return out;
  };
  return {
    blacklist: list(raw?.blacklist),
    whitelist: list(raw?.whitelist),
  };
}

export async function getGameRules(): Promise<GameRulesSnapshot> {
  return normalizeSnapshot(await invoke<Partial<GameRulesSnapshot>>('game.rules.get'));
}

export async function editGameRule(
  kind: GameRuleList,
  rule: string,
  present: boolean,
  baseline: GameRulesSnapshot,
  permit: NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>,
): Promise<GameRuleEditResult> {
  const expired = () => new Error('电源状态已变化，请重新编辑游戏名单。');
  if (!permit.current()) throw expired();
  const expected = { blacklist: baseline.blacklist.includes(rule), whitelist: baseline.whitelist.includes(rule) };
  const result = await invoke<Partial<GameRulesSnapshot> & { ok?: boolean; changed?: boolean; conflict?: boolean; error?: string }>(
    'game.rules.set',
    { edit: { kind, rule, present, expected }, ...permit.wire },
  );
  if (!permit.current()) throw expired();
  if (result?.ok === false && result.conflict === true) return { status: 'conflict', snapshot: normalizeSnapshot(result) };
  if (result?.ok !== true || result.conflict === true || typeof result.changed !== 'boolean') {
    throw new Error(result?.error || '名单保存未确认');
  }
  const snapshot = normalizeSnapshot(result);
  const other = kind === 'blacklist' ? 'whitelist' : 'blacklist';
  if (result.changed && (expected[kind] === present || snapshot[kind].includes(rule) !== present ||
      snapshot[other].includes(rule) !== (!present && expected[other]))) throw new Error('名单回执与本次操作不一致');
  return { status: result.changed ? 'changed' : 'unchanged', snapshot };
}
