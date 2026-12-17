import { ref } from 'vue';
import { invoke } from './ipc';

type Sample = { percent: number; fullMwh?: number; designMwh?: number };
type Reading = Sample & { at: number };
const key = 'ymcc.batteryHealth.last';
function valid(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100;
}
function sample(value: unknown): Sample | null {
  if (valid(value)) return { percent: value };
  if (!value || typeof value !== 'object') return null;
  const { percent, fullMwh, designMwh } = value as Partial<Sample>;
  if (!valid(percent)) return null;
  if (fullMwh && designMwh && fullMwh > 0 && designMwh > 0 &&
      Number.isSafeInteger(fullMwh) && Number.isSafeInteger(designMwh)) {
    return { percent, fullMwh, designMwh };
  }
  return { percent };
}
function restore(): Reading | null {
  try {
    const last = JSON.parse(localStorage.getItem(key) || 'null');
    const reading = sample(last);
    if (reading && Number.isSafeInteger(last.at) && last.at > 0 && last.at <= Date.now()) return { ...reading, at: last.at };
  } catch { /* Storage is optional. */ }
  return null;
}

// Shared across settings remounts so a pending manual read cannot be duplicated.
export const health = ref(restore());
export const checkingHealth = ref(false);
export async function refreshHealth() {
  if (checkingHealth.value) return;
  checkingHealth.value = true;
  let next: Reading | null = null;
  try {
    const reading = sample(await invoke<unknown>('battery.health.read', {}, { timeoutMs: 8000 }));
    if (reading) next = { ...reading, at: Date.now() };
  } catch { /* No error notification or stale value. */ }
  health.value = next;
  checkingHealth.value = false;
  try {
    if (next) localStorage.setItem(key, JSON.stringify(next));
    else localStorage.removeItem(key);
  } catch { /* Keep the session result when storage is unavailable. */ }
}
