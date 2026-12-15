import { detectedGameName, isGameStatusCurrent, isCurrentGameTarget, subscribeGameTargetReadiness, type DetectedGame } from './gamedetect';
import { subscribePolicyGameStatus } from './gamePolicyTarget';
import { canAutoPrepareTrainer, cancelAutomaticTrainerPreparations, getGameTrainerState, getReadyGameTrainer, prepareGameTrainer, readGameTrainerCatalogDueAt, trainerTaskKey, refreshGameTrainerData, subscribeGameTrainerState } from './gameTrainer';
import { startGameTrainerRecovery } from './gameTrainerRecovery';
import { getSettingsGeneration } from './settingsRepository';
import { getUiSetting, refreshUiScopedSwitch } from './uiSettings';
import { captureSharedPowerPublicationPermit, onSharedPowerLifecycle } from './powerLifecycleState';
import { subscribeTrainerLifecycle } from './trainerLifecycle';

const catalogCheckKey = 'yeman.trainer.catalog-next-check.v1';
const catalogStartupDelay = 30_000;
const catalogOpenGrace = 10_000;
const catalogDay = 86_400_000;
const catalogWindowEvents = ['ipc:window.shown', 'ipc:window.restored', 'ipc:window.summoned', 'ipc:window.focus'];

function catalogNextCheck(now: number): number {
  const earliest = now + catalogStartupDelay;
  try {
    const stored = Number(localStorage.getItem(catalogCheckKey));
    if (Number.isSafeInteger(stored) && stored <= now + catalogDay) return Math.max(earliest, stored);
  } catch { /* This hint is optional; the backend owns the refresh budget. */ }
  return earliest;
}

// One subscription in the main renderer; it remains active while YMCC is hidden.
// Automatic work prepares files only. Launching belongs exclusively to the click handler.
export function startGameTrainerAutoPrepare(): () => void {
  let stopped = false;
  // The lifecycle adapter also gates Ready during WebView confirmation.
  let paused = true;
  let initialized = false, preferenceEnabled = false;
  let powerEpoch = 0, preferenceAttempt = -1;
  let preferenceRead: { controller: AbortController; current: () => boolean } | null = null;
  const retirePreferenceRead = () => {
    const read = preferenceRead;
    preferenceRead = null;
    read?.controller.abort();
  };
  let preferenceRetryConfirmed = false, preferenceRetryUsed = false;
  let game: DetectedGame | null = null;
  let gameEpoch = 0;
  let catalogEpoch = 0;
  let sourceGeneration = getSettingsGeneration(), observedPreferenceGeneration = sourceGeneration;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let catalogTimer: ReturnType<typeof setTimeout> | null = null;
  let catalogDueAt = catalogNextCheck(Date.now());
  let restoreCatalogDueAt = true;
  let catalogOpenUntil = 0;
  type CatalogAttempt = { hintRead: AbortController | null; refreshStarted: boolean; powerCurrent: () => boolean };
  let catalogAttempt: CatalogAttempt | null = null;
  const retireCatalogHint = () => {
    const read = catalogAttempt?.hintRead;
    if (!read) return;
    catalogAttempt = null;
    read.abort();
  };
  const onWindowOpened = () => { catalogOpenUntil = Date.now() + catalogOpenGrace; };
  const hasCatalogDemand = () => !!game && isGameStatusCurrent() && isCurrentGameTarget(game) &&
    canAutoPrepareTrainer(detectedGameName(game), game.path);
  const scheduleCatalog = () => {
    if (catalogTimer !== null) clearTimeout(catalogTimer);
    catalogTimer = null;
    if (stopped || paused || !initialized) return;
    if (observedPreferenceGeneration !== getSettingsGeneration()) { onPreferenceChange(); return; }
    if (catalogAttempt || !preferenceEnabled || !hasCatalogDemand()) return;
    const timerEpoch = catalogEpoch;
    catalogTimer = setTimeout(async () => {
      if (timerEpoch !== catalogEpoch) return;
      catalogTimer = null;
      if (stopped || paused || !initialized || !preferenceEnabled || !hasCatalogDemand()) return;
      if (observedPreferenceGeneration !== getSettingsGeneration()) { onPreferenceChange(); return; }
      if (Date.now() < Math.max(catalogDueAt, catalogOpenUntil)) { scheduleCatalog(); return; }
      const power = captureSharedPowerPublicationPermit();
      if (!power) { catalogDueAt = Date.now() + 2500; scheduleCatalog(); return; }
      const generation = getSettingsGeneration();
      const catalogObservation = catalogEpoch;
      const attempt: CatalogAttempt = {
        hintRead: restoreCatalogDueAt ? new AbortController() : null,
        refreshStarted: false,
        powerCurrent: power.current,
      };
      catalogAttempt = attempt;
      const catalogCurrent = () => catalogAttempt === attempt && !stopped && !paused && catalogObservation === catalogEpoch &&
        preferenceEnabled && generation === getSettingsGeneration();
      try {
        // A fresh browser profile can still have a valid durable deadline.
        if (attempt.hintRead) {
          const dueAt = await readGameTrainerCatalogDueAt(attempt.hintRead.signal);
          attempt.hintRead = null;
          if (!catalogCurrent() || !power.current()) return;
          restoreCatalogDueAt = false;
          if (dueAt > Date.now()) catalogDueAt = dueAt;
          if (Date.now() < Math.max(catalogDueAt, catalogOpenUntil)) return;
        }
        if (!hasCatalogDemand() || !power.current()) return;
        attempt.refreshStarted = true;
        const result = await refreshGameTrainerData(power);
        if (!catalogCurrent() || !power.current()) return;
        if (result.catalog?.updated && game && hasCatalogDemand() && getGameTrainerState(detectedGameName(game), game.path)?.state === 'unavailable') {
          const instance = trainerTaskKey(detectedGameName(game), game.path) + '|' + game.pid + '|' + game.processCreated;
          retryAt.delete(instance); transientFailures.delete(instance); schedule();
        }
        const now = Date.now();
        catalogDueAt = Math.max(now + 60_000, Math.min(now + catalogDay, result.retryAfter || now + catalogDay));
        if (result.catalog) {
          try { localStorage.setItem(catalogCheckKey, String(catalogDueAt)); } catch { /* Advisory only. */ }
        }
      } catch {
        if (catalogCurrent() && power.current()) catalogDueAt = Date.now() + 21_600_000;
      } finally {
        if (catalogAttempt === attempt) {
          catalogAttempt = null;
          if (!power.current()) {
            if (attempt.refreshStarted) restoreCatalogDueAt = true;
            catalogDueAt = Math.max(catalogDueAt, Date.now() + 2500);
          }
          scheduleCatalog();
        }
      }
    }, Math.max(0, Math.max(catalogDueAt, catalogOpenUntil) - Date.now()));
  };
  const retryAt = new Map<string, number>();
  const transientFailures = new Map<string, number>();
  let preparing: { instance: string; reservation: number } | null = null;
  const retirePreparation = () => {
    // This is only the in-flight scheduling placeholder, never a completed
    // failure cooldown or the backend's durable download allowance.
    if (preparing && retryAt.get(preparing.instance) === preparing.reservation) retryAt.delete(preparing.instance);
    preparing = null;
    cancelAutomaticTrainerPreparations();
  };
  const retryTransient = (instance: string, retryAfter = Date.now() + 30000) => {
    const failures = (transientFailures.get(instance) || 0) + 1;
    transientFailures.set(instance, failures);
    // Initial attempt plus at most three quick retries per game instance. Download quotas remain backend-owned.
    retryAt.set(instance, failures <= 3 ? Math.max(Date.now() + 5000, Math.min(Date.now() + 60000, Number.isFinite(retryAfter) ? retryAfter : Date.now() + 30000)) : Date.now() + 3600000);
  };
  const schedule = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (stopped || paused || !initialized) return;
    const generation = getSettingsGeneration();
    if (observedPreferenceGeneration !== generation) { onPreferenceChange(); return; }
    if (sourceGeneration !== generation) {
      sourceGeneration = generation;
      retryAt.clear(); transientFailures.clear();
      catalogDueAt = Date.now() + catalogStartupDelay;
      restoreCatalogDueAt = false; // A switch of settings source is a fresh observation.
      retireCatalogHint();
      try { localStorage.removeItem(catalogCheckKey); } catch { /* Advisory only. */ }
      scheduleCatalog();
    }
    if (!preferenceEnabled) { cancelAutomaticTrainerPreparations(); return; }
    const target = game;
    const targetEpoch = gameEpoch;
    const current = () => !stopped && !paused && targetEpoch === gameEpoch && generation === getSettingsGeneration() &&
      isGameStatusCurrent() && !!target && isCurrentGameTarget(target);
    const name = detectedGameName(target);
    if (!target || !isGameStatusCurrent() || !isCurrentGameTarget(target) || !canAutoPrepareTrainer(name, target.path)) return;
    const key = trainerTaskKey(name, target.path);
    const instance = key + '|' + target.pid + '|' + target.processCreated;
    const delay = Math.max(2500, (retryAt.get(instance) || 0) - Date.now());
    timer = setTimeout(() => {
      if (targetEpoch !== gameEpoch) return;
      timer = null;
      if (stopped || paused || !initialized) return;
      if (generation !== getSettingsGeneration()) { schedule(); scheduleCatalog(); return; }
      if (!current()) return;
      if (!preferenceEnabled || game?.pid !== target.pid || game.processCreated !== target.processCreated || trainerTaskKey(detectedGameName(game), game.path) !== key) return;
      const power = captureSharedPowerPublicationPermit();
      if (!power) { schedule(); return; }
      if (retryAt.size >= 128 && !retryAt.has(instance)) { const oldest = retryAt.keys().next().value!; retryAt.delete(oldest); transientFailures.delete(oldest); }
      retryAt.set(instance, Date.now() + 3600000);
      if (getReadyGameTrainer(name, target.path, target)) { retryAt.set(instance, Date.now() + 86400000); schedule(); return; }
      const attempt = { instance, reservation: retryAt.get(instance)! };
      preparing = attempt;
      void prepareGameTrainer(name, {
        automatic: true,
        powerPermit: power,
        processPath: target.path,
        processTarget: { pid: target.pid, processCreated: target.processCreated },
      }).then((result) => {
        if (!current() || !power.current()) return;
        if (result.state === 'failed' && result.retryable === true) retryTransient(instance, result.retryAfter);
        else { transientFailures.delete(instance); retryAt.set(instance, result.state === 'ready' ? Date.now() + 86400000 : Math.max(Date.now() + 3600000, result.retryAfter || 0)); }
      }).catch(() => { if (current() && power.current()) retryTransient(instance); }).finally(() => {
        if (preparing === attempt) {
          preparing = null;
          if (!power.current() && retryAt.get(instance) === attempt.reservation) retryAt.delete(instance);
        }
        if (current()) schedule();
      });
    }, delay);
  };
  const initializePreferences = () => {
    if (stopped || paused || initialized || preferenceRead) return;
    const permit = captureSharedPowerPublicationPermit();
    if (!permit) return;
    if (preferenceAttempt === powerEpoch) {
      if (!preferenceRetryConfirmed || preferenceRetryUsed) return;
      preferenceRetryUsed = true;
    }
    const epoch = powerEpoch, generation = getSettingsGeneration();
    observedPreferenceGeneration = generation;
    preferenceAttempt = epoch;
    const read = preferenceRead = { controller: new AbortController(), current: permit.current };
    // Queue behind the toggle. Its old reply can be retired even when OFF was durable.
    void refreshUiScopedSwitch('trainerAutoPrepare', permit, read.controller.signal).then(saved => {
      if (stopped || paused || epoch !== powerEpoch || generation !== getSettingsGeneration() || !permit.current()) return;
      preferenceEnabled = saved;
      initialized = true;
      schedule(); scheduleCatalog();
    }).catch(() => {
      // Until a current read proves the preference, neither timer may arm.
    }).finally(() => {
      if (preferenceRead !== read) return;
      preferenceRead = null;
      if (initialized || stopped || paused) return;
      if (epoch === powerEpoch && (!permit.current() || generation !== getSettingsGeneration())) preferenceAttempt = -1;
      initializePreferences();
    });
  };
  const onPreferenceChange = () => {
    if (stopped) return;
    const generation = getSettingsGeneration();
    if (observedPreferenceGeneration === generation &&
        (!initialized || preferenceEnabled === getUiSetting('trainerAutoPrepare'))) return;
    observedPreferenceGeneration = generation;
    initialized = false;
    ++powerEpoch; ++gameEpoch; ++catalogEpoch;
    retirePreferenceRead();
    preferenceRetryConfirmed = preferenceRetryUsed = false;
    if (catalogAttempt?.refreshStarted) restoreCatalogDueAt = true;
    retireCatalogHint();
    retirePreparation();
    schedule(); scheduleCatalog();
    initializePreferences();
  };
  const stopRecovery = startGameTrainerRecovery();
  const stopLifecycle = subscribeTrainerLifecycle(() => {
    paused = true;
    initialized = false;
    ++powerEpoch;
    retirePreferenceRead();
    preferenceRetryConfirmed = preferenceRetryUsed = false;
    ++gameEpoch;
    ++catalogEpoch;
    if (timer !== null) clearTimeout(timer);
    if (catalogTimer !== null) clearTimeout(catalogTimer);
    timer = catalogTimer = null;
    // A retired receipt may have left a newer durable deadline. Read it in
    // the next Ready scope before scheduling another refresh.
    if (catalogAttempt?.refreshStarted) restoreCatalogDueAt = true;
    retireCatalogHint();
    retirePreparation();
  }, () => { paused = false; initializePreferences(); }, () => {
    if (stopped || paused || initialized) return;
    if (preferenceAttempt === powerEpoch && !preferenceRetryUsed) preferenceRetryConfirmed = true;
    initializePreferences();
  });
  const stopPublication = onSharedPowerLifecycle(() => {
    if (preferenceRead && !preferenceRead.current()) {
      preferenceAttempt = -1;
      preferenceRetryConfirmed = preferenceRetryUsed = false;
      retirePreferenceRead();
      initializePreferences();
    }
    const attempt = catalogAttempt;
    if (!attempt?.hintRead || attempt.powerCurrent()) return;
    // The lifecycle adapter can retain Ready when only its publication changes.
    // Release this advisory read so the current publication can check the deadline.
    catalogDueAt = Math.max(catalogDueAt, Date.now() + 2500);
    retireCatalogHint();
    scheduleCatalog();
  }, { observePublicationRevision: true });
  const stopGame = subscribePolicyGameStatus((next) => {
    const changed = !!game !== !!next || game && next && (game.pid !== next.pid || game.processCreated !== next.processCreated || game.identityGeneration !== next.identityGeneration || trainerTaskKey(detectedGameName(game), game.path) !== trainerTaskKey(detectedGameName(next), next.path));
    if (changed) { gameEpoch++; retirePreparation(); }
    game = next; schedule(); scheduleCatalog();
  });
  const stopReadiness = subscribeGameTargetReadiness(() => {
    ++gameEpoch;
    // Unknown is not exit: keep the display, catalog and successful receipts.
    // Cancel only automatic work; its old completion cannot restore authority.
    if (!isGameStatusCurrent()) retirePreparation();
    schedule(); scheduleCatalog();
  });
  const stopTrainerState = subscribeGameTrainerState(() => {
    if (observedPreferenceGeneration !== getSettingsGeneration()) onPreferenceChange();
  });
  window.addEventListener('ui-settings:changed', onPreferenceChange);
  window.addEventListener('ui-settings:loaded', onPreferenceChange);
  for (const event of catalogWindowEvents) window.addEventListener(event, onWindowOpened);
  return () => {
    stopped = true;
    retirePreferenceRead();
    retireCatalogHint();
    if (timer !== null) clearTimeout(timer);
    if (catalogTimer !== null) clearTimeout(catalogTimer);
    stopGame();
    stopReadiness();
    stopRecovery();
    stopPublication();
    stopLifecycle();
    stopTrainerState();
    window.removeEventListener('ui-settings:changed', onPreferenceChange);
    window.removeEventListener('ui-settings:loaded', onPreferenceChange);
    for (const event of catalogWindowEvents) window.removeEventListener(event, onWindowOpened);
    cancelAutomaticTrainerPreparations();
  };
}
