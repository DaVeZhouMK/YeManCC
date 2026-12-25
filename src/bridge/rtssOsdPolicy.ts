// The external OSD preference belongs to RTSS, not to a HUD bank or a boot
// appearance. Keep the same conservative defaults as native/rtss/osd_policy.h.
type RtssSettings = { monitorOutput?: unknown; osdBlocked?: unknown };
export function monitorMasterOn(rtss: RtssSettings) {
  const output = rtss.monitorOutput;
  return !output || typeof output !== 'object' || (output as { enabled?: unknown }).enabled !== false;
}
export function rtssOsdBlocked(rtss: RtssSettings) {
  return monitorMasterOn(rtss) || rtss.osdBlocked !== false;
}
export function rearmRtssOnMasterChange(previous: RtssSettings, next: RtssSettings) {
  if (next.osdBlocked === false && (monitorMasterOn(next) || monitorMasterOn(previous) !== monitorMasterOn(next))) {
    next.osdBlocked = true;
  }
}
