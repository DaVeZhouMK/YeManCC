import type { RadialAction } from './model';

export const RADIAL_LEVELS = {
  'system.volume': { label: '系统音量', icon: 'volume', sample: 64 },
  'display.brightness': { label: '屏幕亮度', icon: 'sun', sample: 42 },
} as const satisfies Partial<Record<RadialAction, unknown>>;
export type RadialLevelAction = keyof typeof RADIAL_LEVELS;
export const isRadialLevelAction = (action: unknown): action is RadialLevelAction =>
  action === 'system.volume' || action === 'display.brightness';
export const isRadialPercent = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100;
export const RADIAL_LEVEL_UNAVAILABLE = {
  'system.volume': '当前没有可用的默认播放设备',
  'display.brightness': '当前电源方案不支持 YMCC 亮度调节',
} as const;
export type RadialLevelValues = Partial<Record<RadialLevelAction, number | null>>;
export function normalizeRadialLevels(raw: unknown): RadialLevelValues {
  const result: RadialLevelValues = {};
  if (!raw || typeof raw !== 'object') return result;
  for (const action of Object.keys(RADIAL_LEVELS) as RadialLevelAction[]) {
    const value = (raw as RadialLevelValues)[action];
    if (isRadialPercent(value) || value === null) result[action] = value;
  }
  return result;
}

// Screen-space angles increase clockwise. Sweep from lower left over the top
// to lower right (zero to 100); the missing 120 degrees face straight down.
export const LEVEL_ARC = { x: 248, y: 106, radius: 60, start: 150, sweep: 240, hitWidth: 22 } as const;
export function levelArcPoint(ratio: number, radius: number = LEVEL_ARC.radius): [number, number] {
  const angle = (LEVEL_ARC.start + ratio * LEVEL_ARC.sweep) * Math.PI / 180;
  return [LEVEL_ARC.x + Math.cos(angle) * radius, LEVEL_ARC.y + Math.sin(angle) * radius];
}
export function levelArcPath(ratio = 1): string {
  const [x, y] = levelArcPoint(0), [endX, endY] = levelArcPoint(ratio);
  return `M${x},${y} A${LEVEL_ARC.radius},${LEVEL_ARC.radius} 0 ${ratio > .75 ? 1 : 0} 1 ${endX},${endY}`;
}
export function levelArcValue(x: number, y: number, dragging = false): number | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const dx = x - LEVEL_ARC.x, dy = y - LEVEL_ARC.y, radius = Math.hypot(dx, dy);
  if (radius < 16 || (!dragging && Math.abs(radius - LEVEL_ARC.radius) > LEVEL_ARC.hitWidth)) return null;
  const angle = (Math.atan2(dy, dx) * 180 / Math.PI - LEVEL_ARC.start + 720) % 360;
  if (angle <= LEVEL_ARC.sweep) return Math.round(angle / LEVEL_ARC.sweep * 100);
  const fromEnd = angle - LEVEL_ARC.sweep, fromStart = 360 - angle;
  // Allow the rounded endpoint caps, not a tap in the open gap.
  if (!dragging && Math.min(fromStart, fromEnd) > 15) return null;
  return fromStart < fromEnd ? 0 : 100;
}
