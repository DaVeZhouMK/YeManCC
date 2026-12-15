import type { MonitorSnapshotView } from './monitorData';
import { monitorProofFresh } from './monitorSnapshotSignals';
import { sharedPowerOperationKey, sharedPowerWriteScope, type SharedPowerLifecycleSnapshot } from './powerLifecycleState';

interface ControlPacket { nonce?: string; observedAt?: number; snapshot?: unknown }
interface ControlFeedPorts {
  current: () => SharedPowerLifecycleSnapshot | null;
  watchPower: (listener: (state: SharedPowerLifecycleSnapshot) => void, readyRecheck: (state: SharedPowerLifecycleSnapshot) => void) => () => void;
  watchPacket: (listener: (packet: ControlPacket) => void) => () => void;
  invoke: (command: string, args: object) => Promise<unknown>;
  decode: (raw: unknown) => MonitorSnapshotView | null | undefined;
  now: () => number;
  monotonicNow: () => number;
  nonce: () => string;
}

// Let the original sample and its single Native receipt prompt settle first.
const CONTROL_FEED_SILENCE_MS = 12000;
const CONTROL_FEED_MAX_REGISTRATION_RETRY_MS = 60000;

export function createMonitorControlFeed(port: ControlFeedPorts) {
  const listeners = new Set<(value: MonitorSnapshotView | null) => void>();
  let release: (() => void) | undefined;
  type Lease = { nonce: string; key: string; scope: NonNullable<ReturnType<typeof sharedPowerWriteScope>>;
    openedAt: number; observedAt: number; deliveredAt: number; lastPacketAt: number; silenceDelay: number;
    registered: boolean; registering: boolean; registrationRetryAt: number; registrationDelay: number };
  let lease: Lease | null = null;
  const send = (command: string, args: object) => { void port.invoke(command, args).catch(() => {}); };
  const currentLease = (own: Lease) => lease === own && own.key === sharedPowerOperationKey(port.current());
  async function confirm(command: string, args: () => object | undefined, current: () => boolean): Promise<boolean> {
    for (let attempt = 0; attempt < 2 && current(); ++attempt) {
      const request = args();
      if (!request) return false;
      try { if (await port.invoke(command, request) === true) return true; } catch { /* Retry only while current. */ }
    }
    return false;
  }
  function close() {
    const old = lease;
    lease = null;
    if (old) send('monitor.controlFeed.set', { nonce: old.nonce, enabled: false });
  }
  function register(own: Lease) {
    const state=port.current();
    if(own.key!==sharedPowerOperationKey(state))return;
    own.registering = true;
    own.registrationRetryAt = port.monotonicNow() + own.registrationDelay;
    own.registrationDelay = Math.min(own.registrationDelay * 2, CONTROL_FEED_MAX_REGISTRATION_RETRY_MS);
    void confirm('monitor.controlFeed.set', () => {
      // A publication can advance while this same-scope registration waits for its reply.
      const live = port.current();
      if (sharedPowerOperationKey(live) !== own.key) return;
      return { nonce: own.nonce, enabled: true, scope: own.scope, powerPublicationRevision: live?.publicationRevision };
    },
      () => currentLease(own) && !own.registered).then(ok => {
      if (!currentLease(own)) return;
      own.registering = false;
      own.registered ||= ok;
    });
  }
  function open(key: string, scope: Lease['scope'], silenceDelay: number) {
    const nonce = port.nonce();
    const own: Lease = { nonce, key, scope, openedAt: port.now(), observedAt: 0, deliveredAt: 0,
      lastPacketAt: port.monotonicNow(), silenceDelay, registered: false, registering: false,
      registrationRetryAt: 0, registrationDelay: CONTROL_FEED_SILENCE_MS };
    lease = own;
    register(own);
  }
  function repair(own: Lease, hasReadback = false) {
    if (!currentLease(own) || (!hasReadback && own.silenceDelay > CONTROL_FEED_SILENCE_MS)) return;
    close();
    if (!lease && listeners.size && own.key === sharedPowerOperationKey(port.current())) {
      open(own.key, own.scope, Math.min(own.silenceDelay * 2, CONTROL_FEED_MAX_REGISTRATION_RETRY_MS));
    }
  }
  function canRecover(own: Lease, hasReadback = false) {
    if (!currentLease(own)) return false;
    const now = port.monotonicNow();
    if (!own.registered) return !own.registering && now >= own.registrationRetryAt;
    return (hasReadback || own.silenceDelay === CONTROL_FEED_SILENCE_MS) && now - own.lastPacketAt >= own.silenceDelay;
  }
  function repairIfSilent(own: Lease, hasReadback = false) {
    if (!canRecover(own, hasReadback)) return;
    // Retry the same registration: the command can have arrived despite losing its reply.
    if (!own.registered) register(own);
    else repair(own, hasReadback);
  }
  function readyRecheck(state: SharedPowerLifecycleSnapshot) {
    const own = lease;
    if (own && own.key === sharedPowerOperationKey(state)) repairIfSilent(own);
  }
  function beginReadback() {
    const own = lease;
    if (!own || !canRecover(own, true)) return;
    return (view: MonitorSnapshotView | null) => {
      // Only an existing Native read can justify another replacement without an ACK.
      if (view?.source === 'snapshot' && view.topActive &&
          monitorProofFresh(view.collectedAt, port.now(), 6000) && view.collectedAt >= own.openedAt) repairIfSilent(own, true);
    };
  }
  function reconcile(state: SharedPowerLifecycleSnapshot) {
    const key = sharedPowerOperationKey(state);
    if (lease?.key === key || key !== sharedPowerOperationKey(port.current())) return;
    close();
    const scope = sharedPowerWriteScope(state);
    if (lease || !key || !scope || !listeners.size || key !== sharedPowerOperationKey(port.current())) return;
    open(key, scope, CONTROL_FEED_SILENCE_MS);
  }
  function accept(packet: ControlPacket) {
    const current = lease;
    if (!packet || !current || packet.nonce !== current.nonce || !currentLease(current)) return;
    const at = packet.observedAt;
    if (typeof at !== 'number' || !Number.isSafeInteger(at) || at <= 0) return;
    current.registered = true;
    current.lastPacketAt = port.monotonicNow();
    let usable = false;
    void confirm('monitor.controlFeed.ack', () => ({ nonce: current.nonce, observedAt: at }), () => currentLease(current)).then(ok => {
      if (!currentLease(current)) return;
      if (ok && usable) current.silenceDelay = CONTROL_FEED_SILENCE_MS;
      if (!ok && packet.snapshot === null && at >= current.observedAt) repair(current);
    });
    if (!monitorProofFresh(at, port.now(), 6000) || at < current.openedAt || at <= current.observedAt) return;
    current.observedAt = at;
    const view = port.decode(packet.snapshot);
    // Transmission health is independent of optional sensor validity. Each
    // policy axis keeps its original freshness and validity checks.
    if (view === undefined) return;
    usable = true;
    if (!currentLease(current) || at <= current.deliveredAt) return;
    current.deliveredAt = at;
    for (const listener of [...listeners]) {
      if (!currentLease(current) || current.deliveredAt !== at) break;
      if (listeners.has(listener)) {
        try { listener(structuredClone(view)); } catch { /* Isolate subscribers. */ }
      }
    }
  }
  function subscribe(listener: (value: MonitorSnapshotView | null) => void): () => void {
    const entry = (value: MonitorSnapshotView | null) => listener(value);
    listeners.add(entry);
    if (listeners.size === 1) {
      const stopPackets = port.watchPacket(accept);
      const stopPower = port.watchPower(reconcile, readyRecheck);
      release = () => { stopPower(); stopPackets(); close(); };
    }
    return () => {
      if (!listeners.delete(entry) || listeners.size) return;
      const stop = release;
      release = undefined;
      stop?.();
    };
  }
  return { subscribe, beginReadback };
}
