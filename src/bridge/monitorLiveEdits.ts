// Event-driven UI edits only. No polling, data collection or idle timer.
export interface MonitorEditConfirmation<P> {
  key: string;
  afterOutput?: boolean;
  accepted(preferences: P): void;
}
export interface MonitorEditOwner { key: string; current(): boolean; }
export interface MonitorLiveEditIntent<P, E, O extends MonitorEditOwner = MonitorEditOwner> {
  owner?: O;
  preferences?: boolean;
  output?: boolean;
  steam?: Record<string, number>;
  rtss?: boolean;
  immediate?: boolean;
  confirmation?: MonitorEditConfirmation<P>;
  change?: { key: string; value: E };
}
export interface MonitorLiveEditDeps<P, E, O extends MonitorEditOwner = MonitorEditOwner> {
  snapshot(): P;
  save(preferences: P, changes: ReadonlyMap<string, E>, owner?: O): Promise<{ saved: P; changed?: ReadonlySet<string> } | void>;
  settled?(saved: P): void;
  apply(preferences: P, owner?: O): Promise<void>;
  steam(patch: Record<string, number>, preferences: P, owner?: O): Promise<void>;
  rtss(preferences: P, owner?: O): Promise<void>;
  busy(value: boolean): void;
  failure(error: unknown): void;
  timer(callback: () => void, delay: number): unknown;
  clearTimer(handle: unknown): void;
}
export function createMonitorLiveEdits<P, E = never, O extends MonitorEditOwner = MonitorEditOwner>(deps: MonitorLiveEditDeps<P, E, O>) {
  type Pending = { snapshot: P; preferences: boolean; output: boolean; steam: Record<string, number>; rtss: boolean;
    changes: Map<string, E>; confirmations?: Map<string, MonitorEditConfirmation<P>>; owner?: O };
  let pending: Pending | null = null, timer: unknown = null, running: Promise<void> | null = null, disposed = false;
  function clear() { if (timer !== null) { deps.clearTimer(timer); timer = null; } }
  // UI adoption/feedback observes a committed edit. It cannot veto the
  // remaining output work or another control's confirmation.
  function observe(callback: () => void) { try { callback(); } catch { /* Observer isolation. */ } }
  function confirm(edit: Pending, saved: P, afterOutput: boolean, changed?: ReadonlySet<string>) {
    if (!edit.confirmations) return;
    for (const [key, confirmation] of edit.confirmations) {
      if (edit.owner?.current() === false) break;
      if (!!confirmation.afterOutput === afterOutput && (!changed || changed.has(key)) &&
          !pending?.changes.has(key) && !pending?.confirmations?.has(key)) observe(() => confirmation.accepted(saved));
    }
  }
  async function drain() {
    while (pending) {
      clear(); const edit = pending; pending = null;
      const current = () => edit.owner?.current() !== false;
      if (!current()) continue;
      deps.busy(edit.output || edit.rtss || Object.keys(edit.steam).length > 0);
      try {
        const result = edit.preferences ? await deps.save(edit.snapshot, edit.changes, edit.owner) : undefined;
        if (!current()) continue;
        const saved = result ? result.saved : edit.snapshot;
        if (result && !pending) observe(() => deps.settled?.(saved));
        if (edit.preferences) confirm(edit, saved, false, result ? result.changed : undefined);
        if (edit.output && current()) {
          await deps.apply(saved, edit.owner);
          if (edit.preferences) confirm(edit, saved, true, result ? result.changed : undefined);
        }
        if (current() && Object.keys(edit.steam).length) await deps.steam(edit.steam, saved, edit.owner);
        if (current() && edit.rtss) await deps.rtss(saved, edit.owner);
      } catch (error) { if (current()) deps.failure(error); }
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
  function request(intent: MonitorLiveEditIntent<P, E, O> = {}) {
    if (disposed || intent.owner?.current() === false) return;
    if (pending && (pending.owner?.key !== intent.owner?.key || pending.owner?.current() === false)) pending = null;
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
      changes, confirmations, owner: intent.owner };
    clear();
    if (intent.immediate) { void flush(); return; }
    timer = deps.timer(() => { timer = null; void flush(); }, 150);
  }
  return { request, flush,
    dispose() { disposed = true; return flush(); },
    inspect: () => ({ pending: pending !== null, timer: timer !== null, running: running !== null, disposed }),
  };
}
