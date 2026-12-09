import { invoke, isNativeRuntime } from './ipc';
import { getSharedPowerLifecycle, onSharedPowerLifecycle, sharedPowerOperationKey } from './powerLifecycleState';

export function createMonitorCpuNameSource(deps: {
  current: () => string | undefined;
  watch: (listener: () => void) => () => void;
  read: () => Promise<unknown>;
}) {
  const listeners = new Set<{ listener: (name: string) => void; sent: boolean }>();
  let name = '', attempted: string | undefined, reading = false, subscribing = false, off: (() => void) | undefined;
  function reconcile() {
    if (!listeners.size) return;
    const key = deps.current();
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
    reading = true;
    void (async () => {
      try {
        const value = await deps.read();
        if (listeners.size && deps.current() === key && typeof value === 'string') name = value.trim();
      } catch { /* optional display label */ }
      finally { reading = false; reconcile(); }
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
      stop?.();
    };
  };
}

const subscribeNativeMonitorCpuName = createMonitorCpuNameSource({
  current() {
    const power = getSharedPowerLifecycle();
    return power?.known === true && !power.scopeReadbackPending ? sharedPowerOperationKey(power) : undefined;
  },
  watch: listener => onSharedPowerLifecycle(listener, { observeSuspendSerial: true, observeNotificationSequence: true }),
  read: async () => (await invoke<{ cpuName?: string } | null>('sys.info', {}, { timeoutMs: 3000 }))?.cpuName,
});

export const subscribeMonitorCpuName = (listener: (name: string) => void) =>
  isNativeRuntime ? subscribeNativeMonitorCpuName(listener) : () => {};
