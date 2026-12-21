import { isGameTargetSame } from './gameQuickSession';
import type { DetectedGame } from './gamedetect';
import type { GameSpeedState } from './speedhack';

// A user reset restores normal speed within a live session. It does not end it.
export type GameSpeedValue = number | 'off' | 'unknown';

export function gameSpeedValue(target: DetectedGame | null, state: GameSpeedState | null): GameSpeedValue {
  if (!target?.processCreated || !state || !isGameTargetSame(state, target)) return 'off';
  if (state.cleanupPending) return 'unknown';
  return state.enabled && state.factor > 0 ? state.factor : 'off';
}

export function gameSpeedLabel(value: GameSpeedValue): string {
  if (value === 'off') return '未启用加速';
  if (value === 'unknown') return '状态待确认';
  return value === 1 ? '1× 正常速度' : value + '× 已变速';
}

export function gameSpeedOptions(presets: readonly number[], current: GameSpeedValue) {
  return presets.map(value => ({
    value, disabled: value === 1 && current === 'off',
    label: value === 1 ? gameSpeedLabel(value) : value + '×',
  }));
}

export function gameSpeedUnchanged(current: GameSpeedValue, factor: number): boolean {
  return current === factor || (current === 'off' && factor === 1);
}
