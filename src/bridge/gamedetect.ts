// Shared game detection for all pages.
// Process enumeration is performed by the native shell so polling never
// starts a short-lived PowerShell process.
import { invoke, IpcRemoteError } from './ipc';
import { getSharedPowerLifecycle, onSharedPowerLifecycle, isSharedPowerLifecycleAdmitted, requestSharedPowerLifecycleReconcile } from './powerLifecycleState';
import gameTitlePolicy from '../../PowerControl/GameTitlePolicy.json';
import { registerScheduledTask } from '@/scheduler';

export interface DetectedGame {
  pid: number;
  name: string;
  title: string;
  path: string;
  ts: number;
  processCreated: string;
  /** Ordered native observation and authoritative selection lease. */
  generation?: number;
  identityGeneration?: number;
  source?: 'memory' | 'whitelist' | string;
  whitelistRule?: string;
}

// These policies are immutable; do not compile the same patterns for every label.
const launchModeSuffixes = gameTitlePolicy.launchSuffixes.map(pattern => new RegExp(pattern, 'i'));
const copyrightSuffix = new RegExp(gameTitlePolicy.copyrightSuffix, 'i');

export function stripLaunchModeSuffix(value: string): string {
  let title = value.trim().replace(/\.exe$/i, '');
  let changed = true;
  while (changed) {
    changed = false;
    for (const suffix of launchModeSuffixes) {
      const next = title.replace(suffix, '').trim();
      if (next !== title) {
        title = next;
        changed = true;
      }
    }
  }
  return title;
}

export function cleanGameTitle(value: string): string {
  let title = stripLaunchModeSuffix(value).replace(/\s+/g, ' ').trim();
  title = title.replace(copyrightSuffix, '').trim();
  return title.replace(/[|:,-]+\s*$/, '').trim();
}

export function normalizeGameTitle(value: string): string {
  return cleanGameTitle(value)
    .normalize('NFKD')
    .replace(/[\u2013\u2014]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/gi, '')
    .toLowerCase();
}

export function detectedGameName(game: Pick<DetectedGame, 'title' | 'name'> | null | undefined): string {
  if (!game) return '';
  const title = cleanGameTitle(game.title || '');
  // Drop a trailing distribution-site watermark, keeping a standalone URL intact.
  return title.replace(/\s+[-–—]\s+www\.(?:[a-z0-9-]+\.)+[a-z]{2,24}$/i, '').trim() || cleanGameTitle(game.name || '');
}

export type GameStatusListener = (game: DetectedGame | null) => void;
export type GameTargetIdentity = Pick<DetectedGame, 'pid' | 'processCreated'> &
  Partial<Pick<DetectedGame, 'path' | 'identityGeneration'>>;

type NativeGameSnapshot = Partial<DetectedGame> & {
  valid?: boolean;
  observationState?: 'complete' | 'pending' | 'unavailable';
  requestedPidRejected?: number;
};
interface Observation { game: DetectedGame | null; generation: number; identityGeneration: number; requestMiss?: boolean }
const listeners = new Set<GameStatusListener>();
let pendingStatus = new Set<GameStatusListener>();
const readinessListeners = new Set<(current: boolean) => void>();
const readinessNotifications: boolean[] = [];
let lastReadiness = false;
let notifyingReadiness = false;
let currentGame: DetectedGame | null = null;
let initialized = false;
let currentGeneration = 0;
let currentIdentityGeneration = 0;
let notifiedGeneration = 0;
let versioned = false;
let selectionEpoch = 0;
let committedSelectionEpoch = 0;
let invalidationEpoch = 0;
let cacheDirty = false;
type SummonRead = { generation: number; processCreated: string; current: () => boolean };
type ReadOwner = { foreground: boolean; revoked: boolean; power: ReturnType<typeof getSharedPowerLifecycle>; cancellation: AbortController; summon?: SummonRead };
const activeReads = new Set<ReadOwner>();
const initialPowerWaiters = new Map<ReadOwner, () => void>();
let stopPower: (() => void) | null = null, startingPower = false;
let committedPower: ReturnType<typeof getSharedPowerLifecycle> = null;
let committedPowerRevoked = false;
// Only discovery that established a new or empty selection owes a recheck
// on a later recovery completion. A retained or explicitly selected PID does not.
let provisionalDiscoveryWakeRevision: number | null = null;
let normalRead: { epoch: number; owner: ReadOwner; promise: Promise<DetectedGame | null> } | null = null;
let selectionRead: { pid: number; epoch: number; owner: ReadOwner; promise: Promise<DetectedGame | null> } | null = null;
let readyRecheckAfter: Promise<DetectedGame | null> | null = null;
let stopPollSchedule: (() => void) | null = null;
const DETECTION_TIMEOUT_MS = 8000;
const POLL_MS = 1250;
const EVENT_COALESCE_MS = 100;
const RECOVERY_DELAYS_MS = [500, 1500, 4000] as const;
let lastNativeReadAt = -Infinity;
let nextEventReadAt = 0;
let recoveryNotBefore = 0;
let recoveryAttempts = 0;
let recoveryPower: ReturnType<typeof getSharedPowerLifecycle> = null;
let rejectedPower: ReturnType<typeof getSharedPowerLifecycle> = null;
let backgroundTimer: ReturnType<typeof setTimeout> | null = null;
let backgroundTimerAt = 0;


function samePowerScope(a: ReturnType<typeof getSharedPowerLifecycle>, b: ReturnType<typeof getSharedPowerLifecycle>): boolean {
  return !!a && !!b && a.generation === b.generation && a.observedNotificationSequence === b.observedNotificationSequence &&
    a.suspendSerial === b.suspendSerial;
}
function powerMatches(captured: ReturnType<typeof getSharedPowerLifecycle>, now = getSharedPowerLifecycle()): boolean {
  return isSharedPowerLifecycleAdmitted(captured) && isSharedPowerLifecycleAdmitted(now) && samePowerScope(captured, now) &&
    captured?.admissionRevision === now?.admissionRevision;
}
function readCurrent(owner: ReadOwner): boolean {
  return !owner.revoked && (!owner.power || powerMatches(owner.power)) && (!owner.summon || owner.summon.current());
}
// Readiness observers can recover an established target, but do not start cold discovery or polling.
function hasBackgroundDemand(): boolean { return listeners.size > 0 || (initialized && readinessListeners.size > 0); }
function retireRead(owner: ReadOwner): void {
  if (owner.revoked) return;
  owner.revoked = true;
  activeReads.delete(owner);
  if (normalRead?.owner === owner) normalRead = null;
  if (selectionRead?.owner === owner) selectionRead = null;
  initialPowerWaiters.get(owner)?.();
  // This releases the renderer wait. Native still owns in-flight scan cleanup.
  owner.cancellation.abort();
}
function retireReads(): void {
  const power = getSharedPowerLifecycle();
  for (const owner of activeReads) {
    if (!power || owner.revoked) continue;
    // A cold read can wait for the first fact, but cannot follow it to another scope.
    owner.power ??= power;
    if (!readCurrent(owner)) retireRead(owner);
  }
}
function retireIdleBackgroundReads(): void {
  if (hasBackgroundDemand()) return;
  cancelBackgroundRead();
  for (const owner of activeReads) if (!owner.foreground) retireRead(owner);
}
function releasePowerIfIdle(): void {
  if (listeners.size || readinessListeners.size || activeReads.size || !stopPower) return;
  const release = stopPower; stopPower = null; rejectedPower = null; release();
}
function ensurePower(): void {
  if (stopPower || startingPower) return;
  startingPower = true;
  let observed = false, gameWakeRevision = 0, powerDelivery = 0;
  try { stopPower = onSharedPowerLifecycle(power => {
    const delivery = ++powerDelivery;
    const initial = !observed; observed = true;
    const revision = power.gameWakeRecoveryRevision ?? 0;
    const recoveryCompleted = !initial && revision > gameWakeRevision;
    gameWakeRevision = Math.max(gameWakeRevision, revision);
    const admitted = isSharedPowerLifecycleAdmitted(power);
    retireReads();
    // Aborting an IPC can synchronously deliver a newer public fact.
    if (delivery !== powerDelivery) return;
    if (!admitted) { committedPowerRevoked = true; cacheDirty = true; cancelBackgroundRead(); }
    else {
      // A revoked admission retires its retry budget even when Native keeps
      // the same sleep scope. Notification changes alone do not renew it.
      if (recoveryPower && (recoveryPower.generation !== power.generation ||
          recoveryPower.suspendSerial !== power.suspendSerial ||
          (recoveryPower.admissionRevision ?? 0) !== (power.admissionRevision ?? 0))) {
        recoveryAttempts = 0;
        recoveryNotBefore = 0;
        cancelBackgroundRead();
      }
      recoveryPower = power;
    }
    for (const finish of [...initialPowerWaiters.values()]) finish();
    notifyReadiness();
    if (delivery !== powerDelivery) return;
    if (admitted) {
      if (recoveryCompleted && hasBackgroundDemand() && !isGameStatusCurrent()) {
        const pending = selectionRead?.promise ?? (normalRead?.epoch === selectionEpoch ? normalRead.promise : null);
        if (pending) {
          // Joining a read started before the terminal result must not eat the hint.
          const recheck = () => {
            if (revision === gameWakeRevision && powerMatches(power) && !isGameStatusCurrent())
              void refreshBackground('event');
          };
          void pending.then(recheck, recheck);
          return;
        }
      }
      if (listeners.size && (!initial || stopPollSchedule)) void refreshBackground(initial ? 'poll' : 'event');
      else if (!listeners.size && hasBackgroundDemand() && !isGameStatusCurrent()) void refreshBackground('event');
    }
  }, {
    observeGameWakeRecovery: true,
    observeNotificationSequence: true,
    observeSuspendSerial: true,
    onReadyRecheck: (power) => {
      if (!hasBackgroundDemand() || !powerMatches(power) || isGameStatusCurrent()) return;
      retireReads();
      if (!hasBackgroundDemand() || !powerMatches(power) || isGameStatusCurrent()) return;
      const pending = selectionRead?.promise ?? (normalRead?.epoch === selectionEpoch ? normalRead.promise : null);
      if (!pending) { void refreshBackground('event'); return; }
      // A confirmed Ready readback can arrive while detection still sees a pending target.
      // Remember one follow-up without restarting the active scan or its retry budget.
      if (readyRecheckAfter === pending) return;
      readyRecheckAfter = pending;
      const recheck = () => {
        if (readyRecheckAfter !== pending) return;
        readyRecheckAfter = null;
        if (powerMatches(power) && !isGameStatusCurrent()) void refreshBackground('event');
      };
      void pending.then(recheck, recheck);
    },
  }); } finally { startingPower = false; }
}
async function admitRead(owner: ReadOwner): Promise<void> {
  ensurePower();
  // Shared observation may keep retrying while there is demand. An explicit
  // game selection must release its own wait if the first snapshot never arrives.
  if (!getSharedPowerLifecycle()) await new Promise<void>(resolve => {
    const finish = () => {
      if (!initialPowerWaiters.delete(owner)) return;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, DETECTION_TIMEOUT_MS);
    initialPowerWaiters.set(owner, finish);
  });
  if (owner.revoked || !isSharedPowerLifecycleAdmitted(getSharedPowerLifecycle())) throw new Error('Game target power admission unavailable');
  owner.power ??= getSharedPowerLifecycle();
  if (!readCurrent(owner)) throw new Error('Game target power admission expired');
}

function cancelBackgroundRead(): void {
  if (backgroundTimer !== null) clearTimeout(backgroundTimer);
  backgroundTimer = null;
}
function queueBackgroundRead(at: number): void {
  if (!hasBackgroundDemand() || !isSharedPowerLifecycleAdmitted(getSharedPowerLifecycle()) || backgroundTimer !== null && backgroundTimerAt <= at) return;
  cancelBackgroundRead();
  backgroundTimerAt = at;
  backgroundTimer = setTimeout(() => {
    backgroundTimer = null;
    void refreshBackground('event');
  }, Math.max(0, at - performance.now()));
}
function recoverAfterFailure(): void {
  const delay = RECOVERY_DELAYS_MS[Math.min(recoveryAttempts, RECOVERY_DELAYS_MS.length - 1)];
  recoveryNotBefore = performance.now() + delay;
  // A failed read has only three independent recovery wakes. Further recovery
  // requires the existing poll, a real notification, or an explicit caller.
  if (recoveryAttempts < RECOVERY_DELAYS_MS.length) {
    recoveryAttempts += 1;
    queueBackgroundRead(recoveryNotBefore);
  }
}
function readForBackground(): Promise<DetectedGame | null> {
  return readAuthority(0, true).catch(() => getCurrentGame());
}
function refreshBackground(reason: 'event' | 'poll'): Promise<DetectedGame | null> {
  if (!hasBackgroundDemand() || !isSharedPowerLifecycleAdmitted(getSharedPowerLifecycle()) || (!listeners.size && isGameStatusCurrent())) return Promise.resolve(getCurrentGame());
  retireReads();
  if (selectionRead || normalRead?.epoch === selectionEpoch) return readForBackground();
  const now = performance.now();
  const due = Math.max(recoveryNotBefore, reason === 'poll' ? lastNativeReadAt + POLL_MS : nextEventReadAt);
  if (now < due) {
    // Polling already has a future slot. Events retain a single trailing read.
    if (reason === 'event') queueBackgroundRead(due);
    return Promise.resolve(getCurrentGame());
  }
  cancelBackgroundRead();
  if (reason === 'event') nextEventReadAt = now + EVENT_COALESCE_MS;
  return readForBackground();
}

export function getCurrentGame(): DetectedGame | null {
  return currentGame ? { ...currentGame } : null;
}
export function isGameStatusInitialized(): boolean { return initialized; }
// Preserve fanout order during a same-power selection. A terminal wake fact
// can still invalidate a provisional discovery without changing power scope.
export function isGameStatusPowerCurrent(): boolean {
  const power = getSharedPowerLifecycle();
  return !committedPowerRevoked && powerMatches(committedPower, power) &&
    (provisionalDiscoveryWakeRevision === null || (power?.gameWakeRecoveryRevision ?? 0) <= provisionalDiscoveryWakeRevision);
}
export function isGameStatusCurrent(): boolean {
  // A terminal wake fact can arrive after a discovery changed the selection,
  // without advancing the public power scope. Keep the display until reread.
  return isGameStatusPowerCurrent() && initialized && committedSelectionEpoch === selectionEpoch &&
    !cacheDirty && currentGeneration >= notifiedGeneration;
}

function notifyReadiness(): void {
  const current = isGameStatusCurrent();
  if (current === lastReadiness) return;
  lastReadiness = current;
  readinessNotifications.push(current);
  if (notifyingReadiness) return;
  notifyingReadiness = true;
  try {
    while (readinessNotifications.length) {
      const snapshot = readinessNotifications.shift()!;
      for (const cb of [...readinessListeners]) {
        // An earlier listener can synchronously revoke admission.
        if (snapshot && !isGameStatusCurrent()) break;
        if (!readinessListeners.has(cb)) continue;
        try { cb(snapshot); } catch { /* Readiness observers cannot stop recovery. */ }
      }
    }
  } finally { notifyingReadiness = false; }
}
/** Display admission changes independently from game identity; never replay policies. */
export function subscribeGameTargetReadiness(cb: (current: boolean) => void): () => void {
  const observer = (current: boolean) => cb(current);
  readinessListeners.add(observer);
  ensurePower();
  try { observer(isGameStatusCurrent()); } catch { /* Isolate initial observations too. */ }
  return () => {
    readinessListeners.delete(observer);
    retireIdleBackgroundReads();
    releasePowerIfIdle();
  };
}

function sameIdentity(a: GameTargetIdentity, b: DetectedGame): boolean {
  return a.pid === b.pid && String(a.processCreated) === b.processCreated &&
    (!a.path || a.path.toLowerCase() === b.path.toLowerCase()) &&
    (!a.identityGeneration || !b.identityGeneration || a.identityGeneration === b.identityGeneration);
}
export function isCurrentGameTarget(target: GameTargetIdentity): boolean {
  return isGameStatusCurrent() && !!currentGame && sameIdentity(target, currentGame);
}

function sameGame(a: DetectedGame | null, b: DetectedGame | null): boolean {
  if (!a || !b) return a === b;
  return a.pid === b.pid && a.processCreated === b.processCreated &&
    a.identityGeneration === b.identityGeneration && a.name === b.name &&
    a.title === b.title && a.path === b.path && a.source === b.source && a.whitelistRule === b.whitelistRule;
}
function publish(observation: Observation, owner: ReadOwner, discoveryWakeRevision: number | null): void {
  if (!readCurrent(owner)) throw new Error('Game target power admission expired');
  const changed = !initialized || !sameGame(observation.game, currentGame) ||
    observation.identityGeneration !== currentIdentityGeneration;
  const stillProvisional = provisionalDiscoveryWakeRevision !== null &&
    committedPower?.generation === owner.power?.generation && committedPower?.suspendSerial === owner.power?.suspendSerial &&
    discoveryWakeRevision === provisionalDiscoveryWakeRevision;
  provisionalDiscoveryWakeRevision = !observation.game || changed || stillProvisional ? discoveryWakeRevision : null;
  committedPower = owner.power;
  committedPowerRevoked = false;
  currentGame = observation.game; // decodeSnapshot creates a private object; readers still get copies.
  currentGeneration = observation.generation;
  currentIdentityGeneration = observation.identityGeneration;
  initialized = true;
  cacheDirty = false;
  recoveryAttempts = 0;
  recoveryNotBefore = 0;
  rejectedPower = null;
  cancelBackgroundRead();
  committedSelectionEpoch = selectionEpoch;
  if (changed) pendingStatus = new Set(listeners);
  notifyReadiness();
  // A readiness or status observer can revoke this scope synchronously.
  // The next confirmed read can finish delivery even if the game did not change.
  for (const cb of pendingStatus) {
    if (!readCurrent(owner) || !isGameStatusPowerCurrent()) break;
    pendingStatus.delete(cb);
    try { cb(getCurrentGame()); } catch { /* A consumer cannot prevent another consumer receiving a committed target. */ }
  }
}
function decodeSnapshot(raw: NativeGameSnapshot | null, requestedPid = 0): Observation {
  const requestMiss = requestedPid > 0 && raw?.requestedPidRejected === requestedPid &&
    raw.valid === false && Number(raw.pid) === 0 && raw.observationState === 'unavailable' &&
    raw.generation !== undefined && raw.identityGeneration !== undefined;
  // Keep the last display while readiness is unknown. A yielded background
  // scan must not commit a successful null selection or enable game policies.
  if (raw?.observationState !== undefined && raw.observationState !== 'complete' && !requestMiss) {
    throw new Error(`Game target observation ${raw.observationState}`);
  }
  // A matched native shell versions valid and no-game observations alike.
  // Legacy unversioned shells remain readable, but cannot roll back a versioned session.
  const generation = Number(raw?.generation ?? 0);
  const identityGeneration = Number(raw?.identityGeneration ?? 0);
  const hasVersion = raw?.generation !== undefined || raw?.identityGeneration !== undefined;
  if (hasVersion && (!Number.isSafeInteger(generation) || generation <= 0 ||
      !Number.isSafeInteger(identityGeneration) || identityGeneration <= 0 || identityGeneration > generation)) {
    throw new Error('Invalid game target generation');
  }
  if (!hasVersion && versioned) throw new Error('Unversioned game target response');
  if (!raw) return { game: null, generation: 0, identityGeneration: 0 };
  if (raw.valid === false) {
    if (Number(raw.pid) !== 0) throw new Error('Invalid empty game target');
    return { game: null, generation, identityGeneration, requestMiss };
  }
  const pid = Number(raw.pid);
  const processCreated = raw.processCreated !== undefined ? String(raw.processCreated) : '';
  if (!Number.isSafeInteger(pid) || pid <= 0 || !/^\d+$/.test(processCreated) || /^0+$/.test(processCreated)) {
    throw new Error('Invalid game target identity');
  }
  return { generation, identityGeneration, game: {
    pid, processCreated,
    name: String(raw.name || ''), title: String(raw.title || ''), path: String(raw.path || ''),
    ts: Number(raw.ts) || Date.now(),
    ...(hasVersion ? { generation, identityGeneration } : {}),
    source: raw.source ? String(raw.source) : undefined,
    whitelistRule: raw.whitelistRule ? String(raw.whitelistRule) : undefined,
  } };
}
function followNewSelection(epoch: number): DetectedGame | null | Promise<DetectedGame | null> {
  // The superseding selection owns its result and failure, including before IO.
  const selected = selectionRead;
  if (selected && selected.epoch > epoch) return selected.promise;
  if (!initialized || committedSelectionEpoch !== selectionEpoch || !isGameStatusCurrent()) throw new Error('Game target selection changed');
  return getCurrentGame();
}
async function observeNative(preferredPid: number, epoch: number, owner: ReadOwner): Promise<DetectedGame | null> {
  for (let attempt = 0; attempt <= 2; attempt += 1) {
    if (!owner.foreground && !hasBackgroundDemand()) throw new Error('Game target background observation stopped');
    // A superseding selection can share a result only inside the original power scope.
    if (!readCurrent(owner)) throw new Error('Game target power admission expired');
    // Superseded selections that never reached native must not mutate its valve.
    if (epoch !== selectionEpoch) return followNewSelection(epoch);
    await admitRead(owner);
    if (!readCurrent(owner)) throw new Error('Game target power admission expired');
    if (epoch !== selectionEpoch) return followNewSelection(epoch);
    cancelBackgroundRead();
    lastNativeReadAt = performance.now();
    const invalidationAtStart = invalidationEpoch;
    const automatic = !owner.foreground;
    const wakeRevisionAtStart = getSharedPowerLifecycle()?.gameWakeRecoveryRevision ?? 0;
    const raw = await invoke<NativeGameSnapshot | null>('game.detect', {
      ...(preferredPid > 0 ? { pid: preferredPid } : {}), automatic,
      ...(owner.summon ? { summonGeneration: owner.summon.generation, summonProcessCreated: owner.summon.processCreated } : {}),
      expectedPowerGeneration: owner.power!.generation,
      expectedPowerNotificationSequence: owner.power!.observedNotificationSequence,
      ...(owner.power!.suspendSerial === undefined ? {} : { expectedPowerSuspendSerial: owner.power!.suspendSerial }),
    }, { timeoutMs: DETECTION_TIMEOUT_MS, signal: owner.cancellation.signal });
    if (!readCurrent(owner)) throw new Error('Game target power admission expired');
    // A manual reader may retain an automatic request after it was sent.
    // Its response cannot satisfy force-discovery: issue one explicit read.
    if (automatic && owner.foreground) { attempt -= 1; continue; }
    if (!owner.foreground && !hasBackgroundDemand()) throw new Error('Game target background observation stopped');
    if (epoch !== selectionEpoch) {
      return followNewSelection(epoch);
    }
    if (invalidationAtStart !== invalidationEpoch) {
      if (attempt < 2) continue;
      throw new Error('Game rules changed while reading');
    }
    const observation = decodeSnapshot(raw, preferredPid);
    if (owner.summon && observation.game && observation.game.processCreated !== owner.summon.processCreated)
      throw new Error('Summon process identity changed');
    const wakeRevision = getSharedPowerLifecycle()?.gameWakeRecoveryRevision ?? 0;
    // Discovery started before recovery finished cannot change the target
    // without a fresh read. An explicit PID selection owns its own result.
    if (preferredPid === 0 && (!currentGame || !sameGame(observation.game, currentGame)) &&
        wakeRevision > wakeRevisionAtStart) {
      if (attempt < 2) continue;
      throw new Error('Game recovery completed while reading');
    }
    const floor = Math.max(currentGeneration, notifiedGeneration);
    if (observation.generation < floor) {
      // A stale reply cannot confirm the display cache after public power changed.
      if (isGameStatusCurrent()) return getCurrentGame();
      if (attempt < 2) continue;
      throw new Error('Game target changed while reading');
    }
    if (versioned && (observation.identityGeneration < currentIdentityGeneration ||
        (observation.identityGeneration === currentIdentityGeneration &&
          (!!observation.game !== !!currentGame || observation.game && currentGame &&
            (observation.game.pid !== currentGame.pid || observation.game.processCreated !== currentGame.processCreated ||
             (observation.game.path !== currentGame.path &&
              observation.game.path.toLowerCase() !== currentGame.path.toLowerCase()) ||
             observation.game.source !== currentGame.source || observation.game.whitelistRule !== currentGame.whitelistRule))))) {
      throw new Error('Conflicting game target identity generation');
    }
    if (versioned && observation.generation === currentGeneration &&
        (!sameGame(observation.game, currentGame) || observation.identityGeneration !== currentIdentityGeneration)) {
      throw new Error('Conflicting game target generation');
    }
    if (observation.requestMiss) {
      // Resolve the strict request without turning its local miss into global
      // readiness. The old display stays untrusted until normal discovery.
      cacheDirty = true;
      recoverAfterFailure();
      notifyReadiness();
      if (!readCurrent(owner)) throw new Error('Game target power admission expired');
      return null;
    }
    if (observation.generation) versioned = true;
    publish(observation, owner, preferredPid ? null : wakeRevision);
    // A listener can revoke power or request a new selection during publication.
    if (!readCurrent(owner)) throw new Error('Game target power admission expired');
    if (epoch !== selectionEpoch && selectionRead) return selectionRead.promise;
    return getCurrentGame();
  }
  throw new Error('Game target observation unavailable');
}
function readAuthority(preferredPid = 0, background = false, summon?: SummonRead): Promise<DetectedGame | null> {
  ensurePower(); retireReads();
  const pid = Number.isSafeInteger(preferredPid) && preferredPid > 0 ? preferredPid : 0;
  const power = getSharedPowerLifecycle();
  if (summon && (!pid || !summon.current() || !powerMatches(power)))
    return Promise.reject(new Error('Summon admission expired'));
  if (pid && selectionRead?.pid === pid && !summon && !selectionRead.owner.summon) return selectionRead.promise;
  if (!pid && selectionRead) return selectionRead.promise;
  if (!pid && normalRead?.epoch === selectionEpoch) {
    // A foreground action can retain a read that began as background discovery.
    if (!background) normalRead.owner.foreground = true;
    return normalRead.promise;
  }
  const epoch = pid ? ++selectionEpoch : selectionEpoch;
  const owner: ReadOwner = { foreground: !background || pid > 0, revoked: false, power, cancellation: new AbortController(), summon };
  activeReads.add(owner);
  // Defer native IO until its owner is installed, including reentrant mock/bridge notifications.
  const promise = Promise.resolve().then(() => observeNative(pid, epoch, owner)).catch((error) => {
    // Keep the last display snapshot, but an unconfirmed authority cannot admit a new mutation.
    // A late failure belonging to a superseded selection cannot dirty its successor.
    if (epoch === selectionEpoch && readCurrent(owner)) {
      cacheDirty = true;
      if (isSharedPowerLifecycleAdmitted(getSharedPowerLifecycle())) recoverAfterFailure();
      // Native may have revoked this scope even though its publication did not reach the renderer.
      if (owner.power && !powerMatches(owner.power, rejectedPower) && error instanceof IpcRemoteError &&
          (error.message === 'GAME_TARGET_POWER_ADMISSION_UNAVAILABLE' || error.message === 'GAME_TARGET_POWER_ADMISSION_EXPIRED')) {
        rejectedPower = owner.power;
        requestSharedPowerLifecycleReconcile('game-detect-power-denied');
      }
      notifyReadiness();
    }
    throw error;
  }).finally(() => {
    initialPowerWaiters.delete(owner); activeReads.delete(owner);
    if (selectionRead?.promise === promise) selectionRead = null;
    if (normalRead?.promise === promise) normalRead = null;
    releasePowerIfIdle();
  });
  if (pid) selectionRead = { pid, epoch, owner, promise };
  else normalRead = { epoch, owner, promise };
  if (pid) notifyReadiness();
  return promise;
}

/** All readers consume the same committed target. A forced read also publishes it. */
export async function detectGame(force = false, preferredPid = 0): Promise<DetectedGame | null> {
  if (preferredPid > 0 || force || !isGameStatusCurrent()) {
    const game = await readAuthority(preferredPid);
    return game ? { ...game } : null;
  }
  return getCurrentGame();
}

/** Read-only validation: an old operation must never re-elect its captured PID. */
export async function validateGameTarget(target: GameTargetIdentity): Promise<DetectedGame | null> {
  const game = await refreshGameStatusStrict();
  return game && sameIdentity(target, game) && isCurrentGameTarget(target) ? { ...game } : null;
}
export async function isGameRunning(): Promise<boolean> { return (await detectGame()) !== null; }
export function clearGameCache(): void {
  // Keep the committed identity until a successful native observation replaces it.
  // This compatibility API requests freshness on the next ordinary read.
  cacheDirty = true;
  invalidationEpoch += 1;
  notifyReadiness();
}
export function invalidateExcludeCache(): void { clearGameCache(); }

export async function refreshGameStatusStrict(preferredPid = 0): Promise<DetectedGame | null> {
  const game = await readAuthority(preferredPid);
  return game ? { ...game } : null;
}
export async function refreshSummonedGameStatus(pid: number, summon: SummonRead): Promise<DetectedGame | null> {
  const game = await readAuthority(pid, false, summon);
  return summon.current() && game?.pid === pid && game.processCreated === summon.processCreated ? { ...game } : null;
}
export async function observeGameStatusStrict(): Promise<void> {
  if (!isGameStatusCurrent()) await readAuthority(0, true);
}
export async function refreshGameStatus(preferredPid = 0): Promise<DetectedGame | null> {
  try { return await refreshGameStatusStrict(preferredPid); }
  catch { return getCurrentGame(); } // Transport failure is unknown, never proof of exit.
}

export function subscribeGameStatus(cb: GameStatusListener, options?: { skipEmptyReplay?: boolean }): () => void {
  const observer: GameStatusListener = (game) => cb(game);
  listeners.add(observer);
  ensurePower();
  try {
    const game = getCurrentGame();
    if (game !== null || !options?.skipEmptyReplay) {
      if (initialized && !isGameStatusPowerCurrent()) pendingStatus.add(observer);
      else observer(game);
    }
  } catch { /* Isolate initial observers too. */ }
  if (listeners.size > 0 && !stopPollSchedule) {
    stopPollSchedule = registerScheduledTask(
      'game-status', POLL_MS, () => refreshBackground('poll'),
      { pauseWhenHidden: false, runImmediately: true, releaseReadOnPowerChange: true },
    );
  }
  return () => {
    listeners.delete(observer);
    pendingStatus.delete(observer);
    if (listeners.size === 0) {
      stopPollSchedule?.(); stopPollSchedule = null;
      retireIdleBackgroundReads();
    }
    releasePowerIfIdle();
  };
}

if (typeof window !== 'undefined') {
  const reconcile = () => { if (listeners.size) void refreshBackground('event'); };
  window.addEventListener('ipc:game.target.changed', (event) => {
    const generation = Number((event as CustomEvent<{ generation?: unknown }>).detail?.generation);
    // Native events invalidate observations, but event PID/path data grants no authority.
    if (Number.isSafeInteger(generation) && generation > 0) {
      if (generation <= currentGeneration && isGameStatusCurrent()) return;
      notifiedGeneration = Math.max(notifiedGeneration, generation);
      notifyReadiness();
    } else {
      // Legacy hints cannot supersede an explicit PID selection. Matched native
      // shells use generation ordering; old shells retain the strict result.
      if (!selectionRead) clearGameCache();
    }
    // A late target hint can invalidate a read that already finished on Ready.
    void refreshBackground('event');
  });
  for (const event of ['ipc:window.shown', 'ipc:window.restored', 'ipc:window.summoned',
    'ipc:window.focus']) window.addEventListener(event, reconcile);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (listeners.size) reconcile();
    else if (hasBackgroundDemand() && !isGameStatusCurrent()) {
      requestSharedPowerLifecycleReconcile('game-detect-visible');
    }
  });
  window.addEventListener('ipc:webview.recovering', () => {
    clearGameCache();
    recoveryNotBefore = Math.max(recoveryNotBefore, performance.now() + RECOVERY_DELAYS_MS[0]);
    queueBackgroundRead(recoveryNotBefore);
  });
  window.addEventListener('ipc:game.rules.changed', () => {
    clearGameCache();
    // Readiness-only consumers also need a fresh target, without starting a poll.
    void refreshBackground('event');
  });
}
