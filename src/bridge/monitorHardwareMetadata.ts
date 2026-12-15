import { invoke, isNativeRuntime } from './ipc';
import { beginSharedPowerLifecycleReadback, captureSharedPowerPublicationPermit, onSharedPowerLifecycle, sharedPowerWriteScope, type SharedPowerLifecycleSnapshot } from './powerLifecycleState';

export function createMonitorCpuNameSource(deps: {
  current: () => string | undefined;
  watch: (listener: () => void) => () => void;
  read: (signal: AbortSignal) => Promise<unknown>;
}) {
  const listeners = new Set<{ listener: (name: string) => void; sent: boolean }>();
  let name = '', attempted: string | undefined, subscribing = false, off: (() => void) | undefined;
  let reading: { key: string; controller: AbortController } | undefined;
  function retireRead() {
    const retired = reading;
    reading = undefined;
    retired?.controller.abort();
  }
  function reconcile() {
    if (!listeners.size) return;
    let key = deps.current();
    if (reading && reading.key !== key) {
      retireRead();
      // Abort listeners can advance power or release demand synchronously.
      if (!listeners.size) return;
      key = deps.current();
    }
    if (!key) return;
    if (name) {
      for (const slot of [...listeners]) {
        if (deps.current() !== key) break;
        if (!listeners.has(slot) || slot.sent) continue;
        slot.sent = true;
        try { slot.listener(name); } catch { /* isolate consumers */ }
      }
      return;
    }
    if (reading || attempted === key) return;
    attempted = key;
    const request = { key, controller: new AbortController() };
    reading = request;
    void (async () => {
      try {
        const value = await deps.read(request.controller.signal);
        if (reading === request && deps.current() === key && typeof value === 'string') name = value.trim();
      } catch { /* optional display label */ }
      finally {
        if (reading === request) {
          reading = undefined;
          reconcile();
        }
      }
    })();
  }
  return (listener: (name: string) => void) => {
    const slot = { listener, sent: false };
    listeners.add(slot);
    try {
      if (!off && !subscribing) {
        subscribing = true;
        try { off = deps.watch(() => { if (!subscribing) reconcile(); }); }
        finally { subscribing = false; }
      }
      reconcile();
    }
    catch (error) { listeners.delete(slot); throw error; }
    return () => {
      if (!listeners.delete(slot) || listeners.size) return;
      const stop = off; off = undefined; attempted = undefined;
      retireRead();
      stop?.();
    };
  };
}

const subscribeNativeMonitorCpuName = createMonitorCpuNameSource({
  current() {
    const permit = captureSharedPowerPublicationPermit();
    return permit ? `${permit.operationKey}:${permit.wire.powerPublicationRevision}` : undefined;
  },
  watch: listener => onSharedPowerLifecycle(listener, {
    observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: true,
  }),
  async read(signal) {
    const permit = captureSharedPowerPublicationPermit();
    if (!permit) return;
    const { powerScope, powerPublicationRevision } = permit.wire;
    const value = await invoke<{ cpuName?: string } | null>('sys.info', {}, { timeoutMs: 3000, signal });
    if (!value?.cpuName || signal.aborted || !permit.current()) return;

    // The Native ingress gate may have closed before its WebView broadcast.
    const accept = beginSharedPowerLifecycleReadback();
    const fact = await invoke<SharedPowerLifecycleSnapshot>('power.lifecycle', {}, { timeoutMs: 3000, signal });
    if (signal.aborted || !permit.current()) return;
    accept(fact);
    const confirmedScope = sharedPowerWriteScope(fact);
    if (!permit.current() || fact?.known !== true || fact.scopeReadbackPending ||
        fact.publicationRevision !== powerPublicationRevision ||
        !confirmedScope?.every((value, index) => value === powerScope[index])) return;
    return value.cpuName;
  },
});

export const subscribeMonitorCpuName = (listener: (name: string) => void) =>
  isNativeRuntime ? subscribeNativeMonitorCpuName(listener) : () => {};
