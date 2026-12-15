import { getPolicyGame, subscribePolicyGameStatus } from './gamePolicyTarget';
import { detectedGameName, isGameStatusCurrent, subscribeGameTargetReadiness, type DetectedGame } from './gamedetect';
import { getSettingsGeneration } from './settingsRepository';
import { getSharedPowerLifecycle, isSharedPowerLifecycleAdmitted, onSharedPowerLifecycle, requestSharedPowerLifecycleReadyConfirmation } from './powerLifecycleState';
import { captureGameCustomProfileTarget } from './gameCustomProfileTarget';
import {
  confirmRunningGameCustomWriteSettled, createGameCustomProfile, loadGameCustomConfig, onGameCustomConfigChanged,
  onGameCustomWriteSettled, restorePerformanceScheduleIfConfigured,
  type GameCustomConfig, type GameCustomProfileTarget,
} from './performanceSchedule';

export interface GameProfileAutoMemoryDeps {
  generation: () => number;
  game: () => DetectedGame | null;
  powerReady: () => boolean;
  ready: () => boolean;
  admissionKey: () => string;
  publicationRevision?: () => number | undefined;
  load: (admit: () => boolean, signal: AbortSignal) => Promise<GameCustomConfig>;
  subscribeConfig: (listener: (config: GameCustomConfig) => void) => () => void;
  subscribeGame: (listener: () => void) => () => void;
  subscribeReady: (listener: () => void, onReadyRecheck: () => void) => () => void;
  confirmReady?: (listener: () => void) => () => void;
  subscribeWriteSettled?: (listener: (ticket: number) => void) => () => void;
  confirmWriteSettled: (ticket: number, signal: AbortSignal) => Promise<boolean>;
  create: (target: GameCustomProfileTarget, name: string, options: { automatic: true; admit: () => boolean; signal: AbortSignal }) => Promise<boolean>;
  restore: (admit: () => boolean, signal: AbortSignal) => Promise<unknown>;
}

const LOST_WRITE_HINT_RECHECK_MS = [1000, 2000, 4000] as const;

/** Duplicate observations never create or rewrite a profile. */
export function createGameProfileAutoMemory(deps: GameProfileAutoMemoryDeps) {
  type Candidate = { target: GameCustomProfileTarget; name: string; key: string; admission: string; lifetime: number; optInEpoch: number; controller: AbortController };
  type ConfigRead = { lifetime: number; generation: number; revision: number; powerScope: string; publication: number | undefined; controller: AbortController; started: boolean; rechecked: boolean };
  type ConfigReadConfirmation = { read: ConfigRead; cancel?: () => void };
  type WriteDebt = { ticket: number; checks: number };
  type Attempt = { key: string; failedIn?: string; debt?: WriteDebt };
  type RestoreDebt = { key: string; exe: string };
  type WriteProbe = { debt: WriteDebt; controller: AbortController; timer?: ReturnType<typeof setTimeout> };
  let active = false, lifetime = 0, enabled = false, configGeneration = -1;
  let excluded = new Set<string>();
  let confirmedEntries: GameCustomConfig['entries'] = {};
  let observed = '', handled: Attempt | null = null, loading: ConfigRead | null = null;
  let pending: Candidate | null = null, inFlight: Candidate | null = null;
  let restoreDebt: RestoreDebt | null = null;
  let worker: Promise<void> | null = null, lastError = '', configRevision = 0, optInEpoch = 0;
  let readDebt: (WriteDebt & { read: ConfigRead }) | null = null;
  let readConfirmation: ConfigReadConfirmation | null = null;
  let writeProbe: WriteProbe | null = null;
  let settledThrough = 0, readRetriedThrough = 0, createRetriedThrough = 0;
  let stops: Array<() => void> = [];
  const targetFor = (game: DetectedGame | null) => game && game.pid > 0 && game.processCreated && game.path
    ? captureGameCustomProfileTarget(game, deps.generation()) : null;
  const keyFor = (game: DetectedGame | null) => {
    const target = targetFor(game);
    return target ? JSON.stringify(target) : '';
  };
  const ownsProfile = (candidate: Candidate) => active && lifetime === candidate.lifetime && enabled && candidate.optInEpoch === optInEpoch &&
    !excluded.has(candidate.target.exe) && configGeneration === candidate.target.generation &&
    deps.generation() === candidate.target.generation && keyFor(deps.game()) === candidate.key;
  const admitted = (candidate: Candidate) => ownsProfile(candidate) && !candidate.controller.signal.aborted &&
    deps.ready() && candidate.admission === deps.admissionKey();
  const configReadScopeCurrent = (read: ConfigRead) => !read.controller.signal.aborted && active && read.lifetime === lifetime &&
    read.generation === deps.generation() && read.revision === configRevision &&
    deps.powerReady() && read.powerScope === deps.admissionKey();
  const configReadCurrent = (read: ConfigRead) => configReadScopeCurrent(read) && read.publication === deps.publicationRevision?.();
  function cancelReadConfirmation() {
    const confirmation = readConfirmation;
    readConfirmation = null;
    confirmation?.cancel?.();
  }
  function retireConfigRead() {
    const read = loading;
    const debt = readDebt;
    loading = null;
    readDebt = null;
    cancelReadConfirmation();
    read?.controller.abort();
    debt?.read.controller.abort();
  }
  function pendingTicket(error: unknown): number | undefined {
    const ticket = (error as {pendingGameCustomWriteTicket?: number} | null)?.pendingGameCustomWriteTicket;
    return typeof ticket === 'number' && Number.isSafeInteger(ticket) && ticket > 0 ? ticket : undefined;
  }
  function currentCreateDebt() {
    if (!active || !enabled || inFlight || configGeneration !== deps.generation() || !deps.ready()) return;
    const target = targetFor(deps.game());
    return target && !excluded.has(target.exe) &&
      handled?.failedIn === deps.admissionKey() && handled?.key === JSON.stringify(target) ? handled.debt : undefined;
  }
  function currentWriteDebt(): WriteDebt | undefined {
    if (!loading && readDebt && readDebt.ticket > Math.max(settledThrough, readRetriedThrough) && configReadScopeCurrent(readDebt.read))
      return readDebt;
    const debt = currentCreateDebt();
    return debt && debt.ticket > Math.max(settledThrough, createRetriedThrough) ? debt : undefined;
  }
  function cancelWriteProbe() {
    const probe = writeProbe;
    writeProbe = null;
    if (probe?.timer !== undefined) clearTimeout(probe.timer);
    probe?.controller.abort();
  }
  function syncWriteProbe() {
    const debt = currentWriteDebt();
    if (writeProbe?.debt === debt) return;
    cancelWriteProbe();
    if (!debt || debt.checks >= LOST_WRITE_HINT_RECHECK_MS.length) return;
    const probe: WriteProbe = { debt, controller: new AbortController() };
    writeProbe = probe;
    // The terminal event can be lost. Only the known running ticket gets a
    // limited fallback; the normal operation still checks current admission.
    probe.timer = setTimeout(async () => {
      probe.timer = undefined;
      try {
        if (writeProbe !== probe || currentWriteDebt() !== debt) return;
        ++debt.checks;
        if (await deps.confirmWriteSettled(debt.ticket, probe.controller.signal) &&
            writeProbe === probe && currentWriteDebt() === debt) {
          writeProbe = null;
          settledThrough = Math.max(settledThrough, debt.ticket);
          resumeAfterWrite();
        }
      } catch { /* A failed status read provides no completion evidence. */ }
      finally {
        if (writeProbe === probe) {
          writeProbe = null;
          syncWriteProbe();
        }
      }
    }, LOST_WRITE_HINT_RECHECK_MS[debt.checks]);
  }
  function releaseSettledCreateDebt() {
    const debt = currentCreateDebt();
    if (!debt || debt.ticket > settledThrough || debt.ticket <= createRetriedThrough) return false;
    createRetriedThrough = debt.ticket;
    handled = null;
    return true;
  }
  function resumeAfterWrite() {
    if (!active) return;
    // Native cannot issue a newer ticket while the previous write is running.
    // A terminal hint can only request a fresh scoped read, once per ticket.
    if (readDebt && !configReadScopeCurrent(readDebt.read)) readDebt = null;
    if (!loading && readDebt && readDebt.ticket <= settledThrough && readDebt.ticket > readRetriedThrough) {
      readRetriedThrough = readDebt.ticket;
      readDebt = null;
      reload(false);
    }
    if (releaseSettledCreateDebt()) observe();
    syncWriteProbe();
  }

  async function drain() {
    while (active && pending) {
      const candidate = pending; pending = null; inFlight = candidate;
      const attempt: Attempt = { key: candidate.key };
      let creationSettled = false;
      try {
        if (!admitted(candidate)) continue;
        // A queued candidate can lose public admission before this worker runs.
        handled = attempt;
        const admit = () => admitted(candidate);
        let restore = restoreDebt?.key === candidate.key ? restoreDebt : null;
        if (!restore) {
          const revisionAtCreate = configRevision;
          const created = await deps.create(candidate.target, candidate.name, { automatic: true, admit, signal: candidate.controller.signal });
          const confirmed = confirmedEntries[candidate.target.exe];
          // A later publication can retire the profile before the create receipt arrives.
          const stillEnabled = !!confirmed && confirmed.enabled !== false;
          if (created && ownsProfile(candidate) &&
              (stillEnabled || (configRevision === revisionAtCreate && admit()))) {
            restore = restoreDebt = { key: candidate.key, exe: candidate.target.exe };
          }
        }
        creationSettled = true;
        if (restore && admit()) {
          // A saved profile and its performance restore settle separately.
          await deps.restore(() => restoreDebt === restore && admit(), candidate.controller.signal);
          if (admit() && restoreDebt === restore) restoreDebt = null;
        }
        if (restore && restoreDebt === restore) attempt.failedIn = candidate.admission;
        if (admitted(candidate)) lastError = '';
      } catch (error) {
        if (admitted(candidate)) {
          if (!creationSettled) {
            attempt.failedIn = candidate.admission;
            const ticket = pendingTicket(error);
            if (ticket !== undefined) attempt.debt = { ticket, checks: 0 };
          }
          // A failure in a still-admitted restore remains terminal for this game.
          if (creationSettled && restoreDebt?.key === candidate.key) restoreDebt = null;
          lastError = String((error as Error).message || error);
        } else if (restoreDebt?.key === candidate.key) {
          attempt.failedIn = candidate.admission;
        }
      } finally { if (inFlight === candidate) inFlight = null; resumeAfterWrite(); }
    }
  }
  function launch() {
    if (worker) return;
    worker = Promise.resolve().then(drain).finally(() => { worker = null; if (active && pending) launch(); });
  }
  function observe() {
    if (!active) return;
    // Ready can reopen the same public scope. It cannot renew an old operation.
    if (loading && !configReadCurrent(loading)) {
      // A known write ticket retains its settlement budget across publication changes.
      if (readDebt?.read !== loading || !configReadScopeCurrent(loading)) retireConfigRead();
    }
    if (readConfirmation && !configReadCurrent(readConfirmation.read)) cancelReadConfirmation();
    if (readDebt && !configReadScopeCurrent(readDebt.read)) readDebt = null;
    if (inFlight && !inFlight.controller.signal.aborted && !admitted(inFlight)) {
      handled = null;
      inFlight.controller.abort();
    }
    // A failure that settled before the power notification gets one attempt
    // under the next admission. The original create still checks the file.
    if (handled?.failedIn !== undefined && (!deps.powerReady() || handled.failedIn !== deps.admissionKey())) handled = null;
    if (configGeneration !== deps.generation()) { reload(); syncWriteProbe(); return; }
    const game = deps.game(), target = targetFor(game), key = target ? JSON.stringify(target) : '';
    if (key !== observed) { observed = key; handled = null; pending = null; restoreDebt = null; }
    if (pending && !admitted(pending)) pending = null;
    releaseSettledCreateDebt();
    syncWriteProbe();
    if (!enabled || !game || !target || excluded.has(target.exe) || !deps.ready() || key === handled?.key || pending) return;
    pending = { target,
      name: detectedGameName(game) || game.name, key, admission: deps.admissionKey(), lifetime, optInEpoch, controller: new AbortController() };
    launch();
  }
  function accept(config: GameCustomConfig) {
    ++configRevision;
    confirmedEntries = config.entries;
    cancelReadConfirmation();
    const raw = config.autoMemoryExcluded;
    const next = config.autoMemory === true && (raw === undefined || Array.isArray(raw));
    excluded = new Set(Array.isArray(raw) ? raw.filter((key): key is string => typeof key === 'string').map(key => key.toLowerCase()) : []);
    if (restoreDebt && (!next || excluded.has(restoreDebt.exe) || !config.entries[restoreDebt.exe] || config.entries[restoreDebt.exe].enabled === false)) restoreDebt = null;
    if (next !== enabled) { ++optInEpoch; enabled = next; handled = null; pending = null; }
    configGeneration = deps.generation();
    // Config saves alone do not re-create a deleted profile in the same game.
    observe();
  }
  function reload(canConfirm = true): void {
    if (loading || readDebt || readConfirmation || !active || !deps.powerReady()) return;
    const read: ConfigRead = { lifetime, generation: deps.generation(), revision: configRevision,
      powerScope: deps.admissionKey(), publication: deps.publicationRevision?.(),
      controller: new AbortController(), started: false, rechecked: false };
    loading = read;
    const admit = () => configReadCurrent(read);
    let readFailed = false;
    void Promise.resolve().then(() => {
      if (!admit()) return;
      read.started = true;
      return deps.load(admit, read.controller.signal);
    }).then(config => {
      if (config && configReadCurrent(read)) { loading = null; lastError = ''; accept(config); }
    }).catch(error => {
      if (configReadCurrent(read)) {
        const ticket = pendingTicket(error);
        if (ticket !== undefined) readDebt = { read, ticket, checks: 0 };
        else readFailed = true;
        lastError = String((error as Error).message || error);
      }
    }).finally(() => {
      if (loading !== read) return;
      loading = null;
      if (readFailed && admit() && read.rechecked) reload(false);
      else if (readFailed && canConfirm && admit() && deps.confirmReady) {
        // The retry belongs to the failed read. A write ticket has its own owner.
        const confirmation: ConfigReadConfirmation = { read };
        readConfirmation = confirmation;
        confirmation.cancel = deps.confirmReady(() => {
          if (readConfirmation !== confirmation) return;
          readConfirmation = null;
          if (admit() && configGeneration !== read.generation) reload(false);
        });
      }
      if (!configReadCurrent(read) && configGeneration !== deps.generation()) reload();
      resumeAfterWrite();
    });
  }
  return {
    start() {
      if (active) return;
      active = true; ++lifetime; configGeneration = -1; enabled = false; observed = ''; handled = null;
      confirmedEntries = {};
      settledThrough = readRetriedThrough = createRetriedThrough = 0;
      stops = [deps.subscribeConfig(accept), deps.subscribeGame(observe), deps.subscribeReady(observe, () => {
        if (configGeneration === deps.generation()) return;
        if (loading) {
          // A confirmation that queued this read is not a second opportunity.
          if (loading.started && configReadCurrent(loading)) loading.rechecked = true;
        } else reload(false);
      })];
      if (deps.subscribeWriteSettled) stops.push(deps.subscribeWriteSettled(ticket => {
        settledThrough = Math.max(settledThrough, ticket);
        resumeAfterWrite();
      }));
      void reload();
    },
    stop() {
      active = false; ++lifetime; pending = null;
      restoreDebt = null;
      confirmedEntries = {};
      retireConfigRead();
      cancelWriteProbe();
      inFlight?.controller.abort();
      for (const stop of stops) stop();
      stops = [];
    },
    diagnostics: () => ({ active, enabled, pending: !!pending, busy: !!inFlight, lastError }),
  };
}

const autoMemory = createGameProfileAutoMemory({
  generation: getSettingsGeneration, game: getPolicyGame,
  powerReady: () => isSharedPowerLifecycleAdmitted(getSharedPowerLifecycle()),
  ready: () => isGameStatusCurrent() && isSharedPowerLifecycleAdmitted(getSharedPowerLifecycle()),
  admissionKey: () => {
    const power = getSharedPowerLifecycle();
    return JSON.stringify([power?.generation, power?.observedNotificationSequence, power?.suspendSerial, power?.admissionRevision]);
  },
  publicationRevision: () => getSharedPowerLifecycle()?.publicationRevision,
  load: (admit, signal) => loadGameCustomConfig('read-only', { requireReady: true, displayCurrent: admit, signal, forAutoMemory:true }),
  subscribeConfig: onGameCustomConfigChanged,
  subscribeWriteSettled: onGameCustomWriteSettled,
  confirmReady: requestSharedPowerLifecycleReadyConfirmation,
  confirmWriteSettled: confirmRunningGameCustomWriteSettled,
  subscribeGame: listener => subscribePolicyGameStatus(listener),
  subscribeReady: (listener, onReadyRecheck) => {
    const stops = [subscribeGameTargetReadiness(listener),
      onSharedPowerLifecycle(listener, { observeNotificationSequence: true, observeSuspendSerial: true, observePublicationRevision: true, onReadyRecheck })];
    return () => { for (const stop of stops) stop(); };
  },
  create: createGameCustomProfile,
  restore: (admit, signal) => restorePerformanceScheduleIfConfigured(undefined, { ownsPowerRequest: admit, powerReadSignal: signal }),
});
export const startGameProfileAutoMemory = () => autoMemory.start();
export const stopGameProfileAutoMemory = () => autoMemory.stop();
export const getGameProfileAutoMemoryDiagnostics = () => autoMemory.diagnostics();
