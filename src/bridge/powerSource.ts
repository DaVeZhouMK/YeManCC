// One frontend consumer of the native AC/DC owner. No WMI, shell, sensors or polling.
import { readonly, ref } from 'vue';
import { tdpRuntimeStore } from './tdpRuntimeState';
import { invoke, on } from './ipc';
import { isUiPowerReady, isUiVisible, onUiVisibilityChange } from './uiLifecycle';
import { getSharedPowerLifecycle, onSharedPowerLifecycle } from './powerLifecycleState';

export type PowerSourceMode = 'ac' | 'dc';
export interface PowerSourceSnapshot {
  known: boolean; acLine?: number; ac?: boolean;
  batteryKnown?: boolean; hasBattery?: boolean; revision?: number; generation?: number;
  suspendSerial?: number; observedNotificationSequence?: number;
}
let sourceVersion = 0, generation = 0, nativeRevision = -1;
let nativeMode: PowerSourceMode | null | undefined, nativeBattery: boolean | null = null;
let suspended = false, readEpoch = 0, attemptedVersion = -1;
type ReadyReadScope = { generation: number; suspendSerial: number; notice: number | undefined; admissionRevision: number; publicationRevision: number | undefined };
let readyReadScope: ReadyReadScope | null = null;
let readInFlight: { promise: Promise<boolean>; reconcile: boolean; epoch: number; abort: AbortController } | null = null;
const sourceMode = ref<PowerSourceMode | null>(null);
const batteryPresent = ref<boolean | null>(null);
export const powerSourceMode = readonly(sourceMode);
// Unlike notification deduplication, an unknown interval also retires an
// in-flight application receipt, even if the same supply returns afterwards.
export let powerSourceEpoch = 0;
export const powerSourceBatteryPresent = readonly(batteryPresent);
type SourceNotification = 'immediate' | 'settled' | 'observed';
type SourceHandler = (mode: PowerSourceMode) => void | Promise<void>;
type SourceSubscription = { delivered: number };
const notifications = { immediate: new Map<SourceHandler, SourceSubscription>(), settled: new Map<SourceHandler, SourceSubscription>(), observed: new Map<SourceHandler, SourceSubscription>() };
let lastKnownMode: PowerSourceMode | null = null, sourceTransition = 0;
const startedTransition = { immediate: -1, settled: -1, observed: -1 };
/** Consumers receive only admitted changes, without replay on registration. */
export function onPowerSourceNotification(kind: SourceNotification, handler: SourceHandler): () => void {
  const subscribers = notifications[kind];
  const subscription = subscribers.get(handler) ?? { delivered: startedTransition[kind] };
  subscribers.set(handler, subscription);
  return () => { if (subscribers.get(handler) === subscription) subscribers.delete(handler); };
}
function callConsumer(handler: SourceHandler, mode: PowerSourceMode): void {
  try { void Promise.resolve(handler(mode)).catch(() => { /* isolate asynchronous consumers */ }); }
  catch { /* one consumer must not block the other owners */ }
}
function currentReadyReadScope(scope: ReadyReadScope | null): scope is ReadyReadScope {
  if (!scope || suspended) return false;
  const power = getSharedPowerLifecycle();
  return !!power && power.scopeReadbackPending !== true && isUiPowerReady(power) &&
    power.generation === scope.generation && (power.suspendSerial ?? 0) === scope.suspendSerial &&
    power.observedNotificationSequence === scope.notice && (power.admissionRevision ?? 0) === scope.admissionRevision &&
    power.publicationRevision === scope.publicationRevision;
}
function canReadSource(): boolean {
  // The public cache advances before all subscribers see the new scope.
  return !suspended && (!readyReadScope || currentReadyReadScope(readyReadScope));
}
function notify(kind: SourceNotification, mode: PowerSourceMode, scope: ReadyReadScope): void {
  const transition = sourceTransition;
  if (!currentReadyReadScope(scope)) return;
  startedTransition[kind] = transition;
  const subscribers = notifications[kind];
  for (const [handler, subscription] of [...subscribers]) {
    if (!currentReadyReadScope(scope) || sourceTransition !== transition || sourceMode.value !== mode) break;
    if (subscribers.get(handler) !== subscription || subscription.delivered === transition) continue;
    // A handler may reenter and advance the scope before the next subscriber.
    subscription.delivered = transition;
    callConsumer(handler, mode);
  }
}
function setMode(mode: PowerSourceMode | null, version = sourceVersion): boolean {
  if (version !== sourceVersion) return false;
  if (sourceMode.value !== mode) ++powerSourceEpoch;
  sourceMode.value = mode;
  if (version !== sourceVersion) return false;
  if (mode) {
    if (lastKnownMode !== mode) { lastKnownMode = mode; ++sourceTransition; }
    if (tdpRuntimeStore.get().mode !== mode) tdpRuntimeStore.powerMode(mode);
  } else {
    const current = tdpRuntimeStore.get();
    if (current.mode !== null || current.status !== 'unknown') tdpRuntimeStore.invalidatePower();
  }
  return version === sourceVersion;
}
export function rememberPowerSourceMode(mode: PowerSourceMode): void {
  if (suspended || (mode !== 'ac' && mode !== 'dc') || (sourceMode.value !== null && sourceMode.value !== mode)) return;
  ++sourceVersion; setMode(mode);
}
function validGeneration(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}
function accept(state: PowerSourceSnapshot): boolean {
  if (suspended || !state || typeof state !== 'object' || Array.isArray(state)) return false;
  // Validate the entire receipt before advancing either fence or battery proof.
  if ('known' in state && typeof state.known !== 'boolean') return false;
  if ('ac' in state && typeof state.ac !== 'boolean') return false;
  if ('acLine' in state && state.acLine !== 0 && state.acLine !== 1 && state.acLine !== 255) return false;
  const lineMode = state.acLine === 1 ? 'ac' : state.acLine === 0 ? 'dc' : null;
  const boolMode = typeof state.ac === 'boolean' ? state.ac ? 'ac' : 'dc' : null;
  if ((lineMode && boolMode && lineMode !== boolMode) || (state.acLine === 255 && boolMode)) return false;
  const mode = lineMode ?? boolMode;
  if (state.known === false ? mode !== null : mode === null && state.acLine !== 255) return false;
  if (state.known === true && mode === null) return false;
  if ('batteryKnown' in state && typeof state.batteryKnown !== 'boolean') return false;
  if ('hasBattery' in state && typeof state.hasBattery !== 'boolean') return false;
  if (state.batteryKnown === true && typeof state.hasBattery !== 'boolean') return false;
  if ('generation' in state ? !validGeneration(state.generation) : generation > 0) return false;
  if ('suspendSerial' in state || 'observedNotificationSequence' in state) {
    const scope = readyReadScope;
    if (!scope || state.generation !== scope.generation || state.suspendSerial !== scope.suspendSerial ||
        !Number.isSafeInteger(state.observedNotificationSequence) || state.observedNotificationSequence !== scope.notice) return false;
  }
  if ('revision' in state ? !Number.isSafeInteger(state.revision) || state.revision! < 0 : nativeRevision >= 0) return false;
  const nextGeneration = state.generation ?? generation;
  const nextRevision = state.revision ?? -1;
  // Source receipts can arrive before the lifecycle publication for that wake.
  if (readyReadScope && nextGeneration !== readyReadScope.generation) return false;
  if (nextGeneration < generation || (nextGeneration === generation && nextRevision < nativeRevision)) return false;
  const sameRevision = nextGeneration === generation && nextRevision >= 0 && nextRevision === nativeRevision;
  const battery = state.batteryKnown === true ? state.hasBattery! : null;
  if (sameRevision && ((nativeMode !== undefined && nativeMode !== mode) ||
    (nativeBattery !== null && battery !== null && nativeBattery !== battery))) return false;
  const generationChanged = nextGeneration > generation;
  generation = nextGeneration; nativeRevision = nextRevision; nativeMode = mode;
  nativeBattery = sameRevision && battery === null ? nativeBattery : battery;
  // Reactive observers can synchronously deliver a newer public power boundary.
  const version = ++sourceVersion;
  if (generationChanged || 'batteryKnown' in state) batteryPresent.value = battery;
  return setMode(mode, version) && mode !== null;
}
/** Only a foreground boundary asks the native owner to reconcile. */
async function refreshSnapshot(reconcile: boolean, boundaryEpoch = readEpoch): Promise<boolean> {
  if (!canReadSource() || boundaryEpoch !== readEpoch) return false;
  if (reconcile && batteryPresent.value === false && sourceMode.value === 'ac') return true;
  if (readInFlight) {
    const read = readInFlight, reliable = await read.promise;
    if (!canReadSource() || boundaryEpoch !== readEpoch) return false;
    // Joining a passive or previous-boundary read cannot satisfy a fresh owner reconciliation.
    if (reconcile && !suspended && (!read.reconcile || read.epoch !== readEpoch)) return refreshSnapshot(true, boundaryEpoch);
    return reliable && read.epoch === readEpoch && sourceMode.value !== null;
  }
  if (!reconcile && (sourceMode.value !== null || attemptedVersion === sourceVersion)) return sourceMode.value !== null;
  const version = sourceVersion, epoch = boundaryEpoch;
  attemptedVersion = version;
  const current = () => epoch === readEpoch && canReadSource();
  const abort = new AbortController();
  const request = invoke<PowerSourceSnapshot>('power.sourceSnapshot', reconcile && batteryPresent.value !== false ? { refresh: true } : {}, { timeoutMs: 2000, signal: abort.signal })
    .then(state => {
      if (!current()) return false;
      if (version !== sourceVersion) return sourceMode.value !== null;
      const reliable = accept(state);
      if (!current()) return false;
      attemptedVersion = sourceVersion; return reliable;
    })
    .catch(() => {
      if (!current()) return false;
      if (version !== sourceVersion) return sourceMode.value !== null;
      attemptedVersion = ++sourceVersion; setMode(null); return false;
    })
    .finally(() => { if (readInFlight?.promise === request) readInFlight = null; });
  readInFlight = { promise: request, reconcile, epoch, abort }; return request;
}
/** All consumers share one passive read; failures stay unknown until the next real boundary. */
export async function refreshPowerSourceSnapshot(reconcile = false): Promise<void> { await refreshSnapshot(reconcile); }
export async function readPowerSourceMode(): Promise<PowerSourceMode | null> {
  // An earlier Ready subscriber can ask before the AC/DC subscriber has
  // retired the old cache. Let that synchronous publication finish first.
  if (!canReadSource()) await Promise.resolve();
  if (!canReadSource()) return null;
  let reconcile = false;
  while (sourceMode.value === null) {
    const origin = readyReadScope;
    await refreshPowerSourceSnapshot(reconcile);
    const current = readyReadScope;
    // Keep the caller on the shared read only within the same physical wake.
    if (!origin || !current || origin.generation !== current.generation || origin.suspendSerial !== current.suspendSerial) return null;
    if (origin.notice === current.notice && origin.admissionRevision === current.admissionRevision &&
        origin.publicationRevision === current.publicationRevision) break;
    // A waiter can reach the replacement before the queued foreground owner.
    // Share that owner's fresh read when visible; hidden readers stay passive.
    reconcile = isUiVisible();
  }
  return canReadSource() ? sourceMode.value : null;
}

/** App owns the event lifetime. Every page/action observes the same receipt. */
export function startForegroundPowerSourceRefresh(onForegroundSnapshot: SourceHandler): () => void {
  let active = true, visibilityEpoch = 0, inFlightEpoch: number | null = null;
  let queued: { allowRecheck: boolean; confirmed: boolean } | null = null;
  let readyRecheckEpoch: number | null = null;
  let inFlightAllowsRecheck = false;
  let lifecycleKey = '';
  let notificationSequence: number | undefined;
  let admissionRevision: number | undefined;
  let publicationRevision: number | undefined;
  const retireRead = (): void => {
    // Detach the foreground wait and shared transport before abort can reenter.
    ++visibilityEpoch; ++readEpoch;
    queued = null;
    inFlightEpoch = readyRecheckEpoch = null;
    inFlightAllowsRecheck = false;
    const retired = readInFlight;
    readInFlight = null;
    retired?.abort.abort();
  };
  const queueRead = (allowRecheck: boolean): void => {
    if (!active || !lifecycleKey || suspended || !isUiVisible()) return;
    if (inFlightEpoch !== null) return;
    if (queued) return;
    const owner = { allowRecheck, confirmed: false };
    queued = owner;
    queueMicrotask(() => {
      if (queued !== owner) return;
      queued = null;
      if (!active || suspended || !isUiVisible()) return;
      const epoch = visibilityEpoch; inFlightEpoch = epoch;
      inFlightAllowsRecheck = owner.allowRecheck;
      if (owner.confirmed) readyRecheckEpoch = epoch;
      void refreshSnapshot(true).then(reliable => {
        if (reliable && active && canReadSource() && isUiVisible() && epoch === visibilityEpoch && sourceMode.value) callConsumer(onForegroundSnapshot, sourceMode.value);
      }).finally(() => {
        if (inFlightEpoch !== epoch) return;
        inFlightEpoch = null;
        inFlightAllowsRecheck = false;
        const recheck = readyRecheckEpoch === epoch && sourceMode.value === null;
        readyRecheckEpoch = null;
        if (recheck) queueRead(false);
      });
    });
  };
  const request = (): void => queueRead(true);
  const observe = (state: PowerSourceSnapshot, repair = false, kind?: SourceNotification) => {
    // The shared cache moves before this subscriber receives its callback.
    const scope = readyReadScope;
    if (!active || !currentReadyReadScope(scope)) return;
    const before = sourceMode.value;
    if (!accept(state) || !sourceMode.value || !currentReadyReadScope(scope)) return;
    const mode = sourceMode.value, transition = sourceTransition;
    if (kind) notify(kind, mode, scope);
    // Read-only consumers can catch up from any admitted broadcast, including
    // the heartbeat, without replaying immediate/settled side effects.
    if (sourceTransition === transition && sourceMode.value === mode) notify('observed', mode, scope);
    if (repair && before !== mode && sourceTransition === transition && sourceMode.value === mode && active && currentReadyReadScope(scope)) callConsumer(onForegroundSnapshot, mode);
  };
  let suspendSerial = 0;
  const lifecycle = onSharedPowerLifecycle(state => {
    // A pending scope fences even a source event newer than the retained Ready.
    const scopePending = state.scopeReadbackPending === true;
    if (!active) return;
    const blocked = scopePending || !isUiPowerReady(state);
    const nextSerial = state.suspendSerial ?? 0;
    const nextAdmissionRevision = state.admissionRevision ?? 0;
    const admissionRevoked = admissionRevision !== undefined && nextAdmissionRevision !== admissionRevision;
    const key = `${state.generation}:${blocked}:${nextSerial}`;
    const sameScope = key === lifecycleKey && !admissionRevoked;
    if (sameScope && notificationSequence === state.observedNotificationSequence && publicationRevision === state.publicationRevision) return;
    const suspendChanged = lifecycleKey !== '' && nextSerial !== suspendSerial;
    lifecycleKey = key;
    suspendSerial = nextSerial;
    notificationSequence = state.observedNotificationSequence;
    admissionRevision = nextAdmissionRevision;
    publicationRevision = state.publicationRevision;
    readyReadScope = blocked ? null : { generation: state.generation, suspendSerial, notice: notificationSequence, admissionRevision, publicationRevision };
    if (sameScope && (blocked || (!readInFlight && sourceMode.value !== null))) return;
    // The public owner also supersedes source data cached before it subscribed.
    const generationChanged = !scopePending && state.generation !== generation;
    if (generationChanged) {
      generation = state.generation; nativeRevision = -1; nativeMode = undefined; nativeBattery = null;
    }
    // A coalesced Ready can supersede the response without publishing a pause.
    suspended = blocked;
    const version = ++sourceVersion;
    attemptedVersion = -1; retireRead();
    if (version === sourceVersion && (generationChanged || blocked || suspendChanged || admissionRevoked)) {
      batteryPresent.value = null; setMode(null, version);
    }
    if (!blocked) request();
  }, {
    observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: true,
    onReadyRecheck: () => {
      if (!active || !isUiVisible() || !currentReadyReadScope(readyReadScope)) return;
      // Even a refresh of known state can invalidate the source on failure.
      if (inFlightEpoch === visibilityEpoch) {
        if (inFlightAllowsRecheck) readyRecheckEpoch = visibilityEpoch;
      } else if (queued) {
        if (queued.allowRecheck) queued.confirmed = true;
      } else if (sourceMode.value === null) queueRead(false);
    },
  });
  const stops = [
    on<PowerSourceSnapshot>('power.sourceChanged', state => observe(state, false, 'immediate')),
    on<PowerSourceSnapshot>('power.acChanged', state => observe(state, false, 'settled')),
    on<PowerSourceSnapshot>('power.sourceHeartbeat', state => observe(state, true)),
    lifecycle,
    onUiVisibilityChange(({ visible }) => {
      if (!visible) { retireRead(); return; }
      request(); // Visibility requests AC/DC observation; it never releases power admission.
    }),
  ];
  const showEvents = ['ipc:window.shown', 'ipc:window.maximized', 'ipc:window.summoned'];
  for (const event of showEvents) window.addEventListener(event, request);
  window.addEventListener('focus', request);
  return () => { if (!active) return; active = false; readyReadScope = null; retireRead(); stops.forEach(stop => stop());
    for (const event of showEvents) window.removeEventListener(event, request); window.removeEventListener('focus', request); };
}
