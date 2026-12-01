// Output geometry only; no display enumeration, sensors, timers or saved offsets.
import type { HudCrosshair } from './monitorHudModel';
import { hudPlacement } from './monitorHudProtocol';
import type { HudViewport } from './monitorOutputViewport';
export { validHudViewport, type HudViewport } from './monitorOutputViewport';
export function hudCarrierPlacement(viewport: HudViewport, width: number, height: number, position: number, crosshair?: HudCrosshair) {
  return crosshair && crosshair !== 'none'
    ? { left: 0, top: 0, width: viewport.width, height: viewport.height }
    : hudPlacement(viewport.width, viewport.height, width, height, position);
}
