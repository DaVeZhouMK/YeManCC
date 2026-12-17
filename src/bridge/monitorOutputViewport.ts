export interface HudViewport {
  fitRetry?: boolean;
  width: number; height: number;
  workArea?: { left: number; top: number; width: number; height: number };
}

export function validHudViewport(value: unknown): value is HudViewport {
  const v = value as HudViewport;
  const dimension = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= 16384;
  if (!v || !dimension(v.width) || !dimension(v.height)) return false;
  const a = v.workArea;
  return !a || (dimension(a.width) && dimension(a.height) && Number.isFinite(a.left) && Number.isFinite(a.top) &&
    a.left >= 0 && a.top >= 0 && a.left + a.width <= v.width && a.top + a.height <= v.height);
}
