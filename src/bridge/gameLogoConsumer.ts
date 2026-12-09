// Shared, event-driven consumer of the existing top-menu game recognition.
// One in-flight library read/conversion, eight bounded derived rasters, no poller.
import type { DetectedGame } from './gamedetect';
import type { SharedPowerWriteScope } from './powerLifecycleState';
interface GameLogoPowerPermit {
  key: string;
  powerScope: SharedPowerWriteScope;
  powerPublicationRevision: number;
}
export interface GameLogoResult { image: string; revision: string }
export function createGameLogoConsumer(deps: {
  subscribeGame(listener: (game: DetectedGame | null) => void): () => void;
  power: { current(): GameLogoPowerPermit | null; subscribe(listener: () => void): () => void };
  read(executable: string, permit: GameLogoPowerPermit): Promise<GameLogoResult | null>;
  retryReadOnPublicationRetirement?(error: unknown): boolean;
  prepare(image: string, current: () => boolean): Promise<string | null>;
  now(): number;
}) {
  const listeners = new Map<(image: string) => void, object>();
  const cache = new Map<string, { image: string; at: number }>();
  let off: (() => void) | null = null, offPower: (() => void) | null = null;
  let active = false, pending = false, powerKey: string | undefined;
  let current: DetectedGame | null = null, targetKey = '', displayed = '', epoch = 0, publication = 0;
  const pathKey = (path: string) => path.trim().replace(/\//g, '\\').toLowerCase();
  function publish(image: string, stillCurrent?: () => boolean) {
    if (displayed === image) return;
    displayed = image;
    const sent = ++publication;
    for (const [listener, membership] of [...listeners]) {
      // A nested target reset may have published a newer image; also do not
      // deliver into a slot that was released and recreated during dispatch.
      if (sent !== publication || (stillCurrent && !stillCurrent())) break;
      if (listeners.get(listener) !== membership) continue;
      try { listener(image); } catch { /* isolate consumers */ }
    }
  }
  function syncPower() {
    const key = deps.power.current()?.key;
    if (key === powerKey) return false;
    powerKey = key;
    ++epoch;
    cache.clear();
    publish('');
    return true;
  }
  function receivePower() {
    if (active && syncPower()) void pump();
  }
  async function pump() {
    if (pending || !active || !current) return;
    syncPower();
    // Clearing an old raster can synchronously reenter demand.
    if (pending || !active || !current) return;
    const permit = deps.power.current();
    if (!permit || permit.key !== powerKey) return;
    const own = epoch, game = current, key = pathKey(game.path);
    const stillCurrent = () => own === epoch && active && deps.power.current()?.key === permit.key;
    pending = true;
    try {
      const cached = cache.get(key);
      if (cached && deps.now() >= cached.at && deps.now() - cached.at < 30000) {
        if (stillCurrent()) publish(cached.image, stillCurrent);
        return;
      }
      // A renderer abort is not a Native completion receipt. Keep the single
      // request/conversion slot until settlement; late work cannot publish.
      let raw: GameLogoResult | null;
      try {
        raw = await deps.read(game.path, permit);
      } catch (error) {
        // Native may reject at ingress if only the publication revision moved.
        // Rebind that settled rejection once, inside the same read slot. Never
        // replay a timeout or let a different target/authorization borrow it.
        if (!deps.retryReadOnPublicationRetirement?.(error) || !stillCurrent()) throw error;
        const next = deps.power.current();
        if (!next || next.key !== permit.key || next.powerPublicationRevision <= permit.powerPublicationRevision) throw error;
        raw = await deps.read(game.path, next);
      }
      if (!stillCurrent()) return;
      const image = raw ? await deps.prepare(raw.image, stillCurrent) : '';
      if (image === null || !stillCurrent()) return;
      cache.delete(key); cache.set(key, { image, at: deps.now() });
      while (cache.size > 8) cache.delete(cache.keys().next().value!);
      publish(image, stillCurrent);
    } catch { if (stillCurrent()) publish(''); }
    finally {
      if (active) syncPower();
      pending = false;
      if (own !== epoch && active && current) void pump();
    }
  }
  function receive(game: DetectedGame | null) {
    const valid = game && Number.isSafeInteger(game.pid) && game.pid > 0 && /^\d+$/.test(game.processCreated) && game.processCreated !== '0' && /^[a-z]:[\\/].+\.exe$/i.test(game.path);
    const next = valid ? [game!.pid, game!.processCreated, pathKey(game!.path)].join('|') : '';
    current = valid ? { ...game! } : null;
    if (next === targetKey) return;
    targetKey = next; ++epoch; publish('');
    if (current) void pump();
  }
  return {
    subscribe(listener: (image: string) => void) {      if (active) receivePower();
      const membership = listeners.get(listener) ?? {};
      listeners.set(listener, membership);
      try { listener(displayed); } catch { /* isolated */ }
      if (!active) {
        active = true;
        offPower = deps.power.subscribe(receivePower);
        off = deps.subscribeGame(receive);
      }
      let closed = false;
      return () => { if (closed) return; closed = true;
        if (listeners.get(listener) !== membership) return;
        listeners.delete(listener); if (!listeners.size) {
        active = false; ++epoch; off?.(); off = null; offPower?.(); offPower = null;
        current = null; targetKey = ''; displayed = ''; powerKey = undefined; cache.clear();
      } };
    },
    invalidate() { cache.clear(); if (!active) return; ++epoch; publish(''); if (current) void pump(); },
  };
}
