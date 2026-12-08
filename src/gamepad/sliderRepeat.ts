/** Default interval ramp; individual controls can opt into rate and step changes. */
export const EDIT_REPEAT_BASE_MS = 55;
export const EDIT_REPEAT_MIN_MS = 25;
export const EDIT_REPEAT_DELAY_MS = 400;
export const EDIT_REPEAT_RAMP_MS = 1600;

export const PERFORMANCE_EDIT_REPEAT_RATE = 70;
export const SAVING_LEVEL_EDIT_REPEAT_RATE = 50;
export const EDIT_LARGE_STEP_AFTER_MS = 1000;
export const EDIT_LARGE_STEP = 5;

export function editRepeatRate(ratePercent: number): number {
  return ratePercent === PERFORMANCE_EDIT_REPEAT_RATE || ratePercent === SAVING_LEVEL_EDIT_REPEAT_RATE ? ratePercent : 100;
}

export function heldEditSteps(heldMs: number, largeStep = 1): number {
  return Number.isFinite(heldMs) && heldMs >= EDIT_LARGE_STEP_AFTER_MS && Number.isSafeInteger(largeStep) && largeStep > 1 ? largeStep : 1;
}

/** Same interval ramp and rate rounding as the native UI input consumer. */
export function editRepeatInterval(heldMs: number, baseMs = EDIT_REPEAT_BASE_MS, accelerate = true, ratePercent = 100): number {
  const base = Number.isFinite(baseMs) && baseMs > 0 ? Math.max(5, Math.min(220, Math.floor(baseMs))) : EDIT_REPEAT_BASE_MS;
  const held = Number.isFinite(heldMs) ? Math.max(0, heldMs) : 0;
  const ramp = accelerate ? Math.min(EDIT_REPEAT_RAMP_MS, Math.max(0, held - EDIT_REPEAT_DELAY_MS)) : 0;
  const interval = base - Math.floor(ramp * (base - Math.min(base, EDIT_REPEAT_MIN_MS)) / EDIT_REPEAT_RAMP_MS);
  return Math.ceil(interval * 100 / editRepeatRate(ratePercent));
}
