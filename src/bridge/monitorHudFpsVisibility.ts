// Display admission only. Consume genuine YMCC proofs; never sample or renew them.
import type { HudData } from './monitorHudModel';
import { isMonitorFpsSource, isLosslessFpsSource, isPmFpsSource } from './monitorFrameTime';
export const HUD_FPS_ENTRY_MS = 3000;
export const HUD_FPS_FAMILY = ['fps', 'fps1', 'frametime', 'frametimeGraph'] as const;
export function createHudFpsVisibilityGate(deps: {
  now(): number; emit(ready: boolean): void;
  setTimer(fn: () => void, ms: number): unknown; clearTimer(id: unknown): void;
}) {
  let latest: HudData | null = null, ready = false, qualified = false, target = '', startedAt = 0, revision = 0;
  let firstObservation = 0, lastObservation = 0, lastDeadline = 0;
  let recoveryUntil = 0, wasPm = false;
  let hardwareObservation = 0, displayedObservation = 0, losslessObservation = 0;
  let timer: unknown = null, timerAt = 0, token = 0, disposed = false;
  const cancel = () => { ++token; if (timer !== null) deps.clearTimer(timer); timer = null; timerAt = 0; };
  const publish = (next: boolean) => { if (next !== ready) { ready = next; deps.emit(next); } };
  const clearTracking = () => { cancel(); qualified = wasPm = false; target = ''; recoveryUntil = startedAt = firstObservation = lastObservation = lastDeadline = hardwareObservation = displayedObservation = losslessObservation = 0; };
  const reset = () => { clearTracking(); publish(false); };
  const withdraw = () => { cancel(); publish(false); };
  function refresh() {
    if (disposed || !latest) return;
    const ownRevision = revision;
    const now = deps.now(), fps = latest.values.fps;
    const valid = !latest.stale && typeof fps === 'number' && Number.isFinite(fps) && fps >= 1 && fps <= 1000000;
    // PresentMon can briefly select another app before the second game poll.
    // Retain entry progress only; the next game proof must still overlap.
    const retainLineage = () => firstObservation > 0 &&
      Number.isFinite(now) && now >= startedAt && (now < lastDeadline + 6000 || now < recoveryUntil);
    if (!valid || !Number.isFinite(now)) {
      // A missing/aged projection is not evidence of a producer gap. Keep only
      // the qualification history, never an expired value. A later fresh proof
      // must still match the target, source order and preceding deadline.
      // An explicit zero/sub-one/invalid reading still restarts entrance.
      const missing = fps == null || (latest.stale && typeof fps === 'number' && Number.isFinite(fps) && fps >= 1 && fps <= 1000000);
      if (missing && (!latest.fpsTarget || latest.fpsTarget === target) && retainLineage()) {
        // A live hardware-only update can preserve admission, never the FPS value.
        const until = latest.freshUntil?.hardware ?? 0;
        // A queued empty update at the boundary may preserve, not extend,
        // the last live hardware window while the next poll is in transit.
        const limit = now < lastDeadline + 6000 ? until : Math.min(until,recoveryUntil);
        recoveryUntil = qualified && !latest.stale && now >= lastDeadline && until > now &&
          until <= now + 6000 && target.startsWith(latest.hardwareSession + '|') &&
          /^[1-9]\d*\|[1-9]\d*\|[1-9]\d*$/.test(target) ? limit : 0;
        withdraw();
      } else reset();
      return;
    }
    // Offline style fixtures have no game lifetime and keep immediate previews.
    if (latest.source === 'fixture') { clearTracking(); publish(true); return; }
    const provider = latest.fpsSource;
    if (!isMonitorFpsSource(provider)) { reset(); return; }
    const at = latest.fpsObservedAt, end = latest.freshUntil?.fps, nextTarget = latest.fpsTarget;
    if (typeof at !== 'number' || !Number.isSafeInteger(at) || at <= 0 || at > now ||
        typeof end !== 'number' || !Number.isSafeInteger(end) || end > now + 6000 || end <= at || end > at + 6000 ||
        typeof nextTarget !== 'string' || !nextTarget.length) { reset(); return; }
    if (end <= now) {
      // A background renderer may run this timer before its queued fresh frame.
      // A timer firing first must not reset a continuous observation sequence.
      if (retainLineage() && nextTarget === target && at === lastObservation && end === lastDeadline) withdraw();
      else reset();
      return;
    }
    // Delivery time is not a producer gap. A newer genuine observation whose
    // interval overlaps the previous proof keeps qualification, even if a
    // background renderer delivers it after the earlier deadline.
    const lossless = isLosslessFpsSource(provider);
    const previousObservation = lossless ? losslessObservation : provider === 'hwinfo-presented' ? hardwareObservation : displayedObservation;
    // Compare the gap on the producer clock. At a 3s cadence the returning
    // poll can land exactly 6s after expiry and arrive a collector tick later.
    // The intervening hardware receipt must still be live at delivery.
    const recovered = now < recoveryUntil && at <= lastDeadline + 6000 &&
      target.startsWith(latest.hardwareSession + '|');
    if (wasPm !== isPmFpsSource(provider) || target !== nextTarget || at < previousObservation || now < startedAt ||
        (lastDeadline > 0 && at > lastDeadline && !recovered)) {
      reset();
      // Notifications may synchronously release/reset the gate or accept a
      // newer game. The interrupted refresh must not overwrite that state.
      if (disposed || revision !== ownRevision) return;
      target = nextTarget; startedAt = now; firstObservation = at;
    }
    recoveryUntil = 0;
    wasPm = isPmFpsSource(provider);
    lastObservation = at; lastDeadline = end;
    if (provider === 'hwinfo-presented') hardwareObservation = at;
    else if (lossless) losslessObservation = at;
    else displayedObservation = at;
    // A timer/transport repeat of one cached success cannot satisfy entrance.
    const entryAt = startedAt + HUD_FPS_ENTRY_MS;
    const observed = at - firstObservation >= HUD_FPS_ENTRY_MS;
    // PM already observed >=4 distinct display events over >=100 ms. A
    // cached HW packet still has to satisfy the old three-second admission.
    qualified = isPmFpsSource(provider) ? end===at+2500 : qualified || (now >= entryAt && observed);
    publish(qualified);
    if (disposed || revision !== ownRevision) return;
    // Two slow HW polls can already span 3s before the local wait finishes.
    const wakeAt = !qualified && observed ? Math.min(entryAt, end) : end;
    if (timer !== null && timerAt > now && timerAt <= wakeAt) return;
    cancel(); timerAt = wakeAt; const own = ++token;
    timer = deps.setTimer(() => { if (disposed || own !== token) return; timer = null; timerAt = 0; refresh(); }, Math.max(1, Math.ceil(wakeAt - now)));
  }
  return {
    accept(data: HudData) { if (!disposed) { ++revision; latest = data; refresh(); } },
    reset() { ++revision; latest = null; reset(); },
    dispose() { disposed = true; ++revision; latest = null; cancel(); },
    ready: () => ready, pending: () => timer !== null,
  };
}
