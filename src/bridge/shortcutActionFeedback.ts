/** Shortcut results for monitor consumers. This module never renders or performs an action. */
import { on } from './ipc';
import type { SharedPowerWriteScope } from './powerLifecycleState';

export const SHORTCUT_FEEDBACK_EVENT = 'input.shortcutFeedback';
export type ShortcutFeedbackState = 'applied' | 'saved' | 'pending' | 'failed';
export interface ShortcutActionFeedback {
  schemaVersion: 1;
  id: string;
  actionId: string;
  origin: 'controller-shortcut' | 'updater' | 'monitor';
  state: ShortcutFeedbackState;
  title: string;
  message: string;
  occurredAtUnixMs: number;
  expiresAtUnixMs: number;
  powerGeneration: number;
  powerScope?: SharedPowerWriteScope;
  powerPublicationRevision?: number;
  value?: { text: string; number?: number; unit?: string; min?: number; max?: number };
  presentation: { fullscreen: true; leftMonitor: true };
}

export function normalizeShortcutActionFeedback(raw: unknown, now = Date.now()): ShortcutActionFeedback | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Partial<ShortcutActionFeedback>;
  const text = (item: unknown, max: number): item is string => typeof item === 'string' && item.length > 0 && item.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(item);
  if (value.schemaVersion !== 1 || (value.origin !== 'controller-shortcut' && !(value.origin === 'monitor' && ['monitor.dragLock','monitor.template','monitor.mouseMode','monitor.cpuAlert'].includes(value.actionId??'') && value.state === 'applied') && !(value.origin === 'updater' && value.actionId === 'app.updateReady' && value.state === 'saved')) || !text(value.id, 128) || !text(value.actionId, 80) ||
      !['applied', 'saved', 'pending', 'failed'].includes(String(value.state)) || !text(value.title, 64) || !text(value.message, 256) ||
      !Number.isSafeInteger(value.occurredAtUnixMs) || !Number.isSafeInteger(value.expiresAtUnixMs) || !Number.isSafeInteger(value.powerGeneration)) return null;
  if (value.actionId === 'monitor.mouseMode' && (value.origin !== 'monitor' ||
      (value.value?.text !== 'mouse' && value.value?.text !== 'gamepad'))) return null;
  const occurredAtUnixMs = value.occurredAtUnixMs!, expiresAtUnixMs = value.expiresAtUnixMs!;
  if (value.powerGeneration! < 0 || occurredAtUnixMs > now + 1000 || expiresAtUnixMs <= now || expiresAtUnixMs <= occurredAtUnixMs || expiresAtUnixMs - occurredAtUnixMs > 10000) return null;
  const result: ShortcutActionFeedback = {
    schemaVersion: 1, id: value.id, actionId: value.actionId, origin: value.origin!, state: value.state!,
    title: value.title, message: value.message, occurredAtUnixMs, expiresAtUnixMs, powerGeneration: value.powerGeneration!,
    presentation: { fullscreen: true, leftMonitor: true },
  };
  // Keep the producer's authorization across normalization and re-normalization.
  if (value.powerScope !== undefined) {
    const scope = value.powerScope;
    if (!Array.isArray(scope) || scope.length !== 3 || scope[0] !== result.powerGeneration || scope[0] <= 0 ||
        !Number.isSafeInteger(scope[1]) || scope[1] < 0 || !Number.isSafeInteger(scope[2]) || scope[2] < 0) return null;
    result.powerScope = [scope[0], scope[1], scope[2]];
  }
  if (value.powerPublicationRevision !== undefined) {
    if (!result.powerScope || !Number.isSafeInteger(value.powerPublicationRevision) || value.powerPublicationRevision < 0) return null;
    result.powerPublicationRevision = value.powerPublicationRevision;
  }
  if (value.value && text(value.value.text, 96)) {
    result.value = { text: value.value.text };
    if (typeof value.value.number === 'number' && Number.isFinite(value.value.number)) result.value.number = value.value.number;
    if (text(value.value.unit, 16)) result.value.unit = value.value.unit;
    const {min, max} = value.value;
    if (typeof min === 'number' && typeof max === 'number' &&
        Number.isFinite(min) && Number.isFinite(max) && min < max) {
      result.value.min = min;
      result.value.max = max;
    }
  }
  return result;
}

/** One native subscription, bounded duplicate history, no timer and no replay after mounting. */
export function createShortcutFeedbackChannel(subscribe: (listener: (raw: unknown) => void) => () => void, clock = Date.now) {
  const listeners = new Set<(value: ShortcutActionFeedback) => void>();
  const seen = new Map<string, number>();
  let stop: (() => void) | null = null;
  return {
    subscribe(listener: (value: ShortcutActionFeedback) => void) {
      listeners.add(listener);
      if (!stop) stop = subscribe(raw => {
        const now = clock(), value = normalizeShortcutActionFeedback(raw, now);
        if (!value) return;
        for (const [id, expires] of seen) if (expires <= now) seen.delete(id);
        if (seen.has(value.id)) return;
        seen.set(value.id, value.expiresAtUnixMs);
        while (seen.size > 128) seen.delete(seen.keys().next().value!);
        for (const consume of [...listeners]) { try { consume(structuredClone(value)); } catch { /* Display failures cannot affect actions or other consumers. */ } }
      });
      let active = true;
      return () => {
        if (!active) return;
        active = false; listeners.delete(listener);
        if (!listeners.size) { stop?.(); stop = null; seen.clear(); }
      };
    },
  };
}
const feedbackChannel = createShortcutFeedbackChannel(listener => on(SHORTCUT_FEEDBACK_EVENT, listener));
export const onShortcutActionFeedback = feedbackChannel.subscribe;
