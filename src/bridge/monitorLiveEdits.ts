// Event-driven UI edits only. No polling, data collection or idle timer.
export interface MonitorEditConfirmation<P> {
  key: string;
  afterOutput?: boolean;
  accepted(preferences: P): void;
}
export interface MonitorLiveEditIntent<P, E> {
  preferences?: boolean;
  output?: boolean;
  steam?: Record<string, number>;
  rtss?: boolean;
  immediate?: boolean;
  confirmation?: MonitorEditConfirmation<P>;
  change?: { key: string; value: E };
}
export interface MonitorLiveEditDeps<P, E> {
  snapshot(): P;
  save(preferences: P, changes: ReadonlyMap<string, E>): Promise<{ saved: P; changed?: ReadonlySet<string> } | void>;
  settled?(saved: P): void;
  apply(preferences: P): Promise<void>;
  steam(patch: Record<string, number>, preferences: P): Promise<void>;
  rtss(preferences: P): Promise<void>;
  busy(value: boolean): void;
  failure(error: unknown): void;
  timer(callback: () => void, delay: number): unknown;
  clearTimer(handle: unknown): void;
}
export function createMonitorLiveEdits<P, E = never>(deps: MonitorLiveEditDeps<P, E>) {
  type Pending = { snapshot: P; preferences: boolean; output: boolean; steam: Record<string, number>; rtss: boolean;
    changes: Map<string, E>; confirmations?: Map<string, MonitorEditConfirmation<P>> };
  let pending: Pending | null = null, timer: unknown = null, running: Promise<void> | null = null, disposed = false;
  function clear() { if (timer !== null) { deps.clearTimer(timer); timer = null; } }
  function confirm(edit: Pending, saved: P, afterOutput: boolean, changed?: ReadonlySet<string>) {
    if (!edit.confirmations) return;
    for (const [key, confirmation] of edit.confirmations) {
      if (!!confirmation.afterOutput === afterOutput && (!changed || changed.has(key)) &&
          !pending?.changes.has(key) && !pending?.confirmations?.has(key)) confirmation.accepted(saved);
    }
  }
  async function drain() {
    while (pending) {
      clear(); const edit = pending; pending = null;
      deps.busy(edit.output || edit.rtss || Object.keys(edit.steam).length > 0);
      try {
        const result = edit.preferences ? await deps.save(edit.snapshot, edit.changes) : undefined;
        const saved = result ? result.saved : edit.snapshot;
        if (result && !pending) deps.settled?.(saved);
        if (edit.preferences) confirm(edit, saved, false, result ? result.changed : undefined);
        if (edit.output) {
          await deps.apply(saved);
          if (edit.preferences) confirm(edit, saved, true, result ? result.changed : undefined);
        }
        if (Object.keys(edit.steam).length) await deps.steam(edit.steam, saved);
        if (edit.rtss) await deps.rtss(saved);
      } catch (error) { deps.failure(error); }
      finally { deps.busy(false); }
    }
  }
  function flush(): Promise<void> {
    clear();
    if (running) return running;
    // A request accepted while drain settles still belongs to this flush. Join
    // its continuation so close/dispose cannot finish before the latest apply.
    running = Promise.resolve().then(drain).finally(() => { running = null; if (pending) return flush(); });
    return running;
  }
  function request(intent: MonitorLiveEditIntent<P, E> = {}) {
    if (disposed) return;
    const snapshot = deps.snapshot();
    let confirmations = pending?.confirmations;
    const changes = pending?.changes ?? new Map<string, E>();
    if (intent.change) {
      changes.set(intent.change.key, intent.change.value);
      confirmations?.delete(intent.change.key);
    }
    if (intent.confirmation) {
      confirmations ??= new Map();
      confirmations.set(intent.confirmation.key, intent.confirmation);
    }
    pending = { snapshot, preferences: !!intent.preferences || !!pending?.preferences,
      output: !!intent.output || !!pending?.output, steam: { ...pending?.steam, ...intent.steam }, rtss: !!intent.rtss || !!pending?.rtss,
      changes, confirmations };
    clear();
    if (intent.immediate) { void flush(); return; }
    timer = deps.timer(() => { timer = null; void flush(); }, 150);
  }
  return { request, flush,
    dispose() { disposed = true; return flush(); },
    inspect: () => ({ pending: pending !== null, timer: timer !== null, running: running !== null, disposed }),
  };
}
