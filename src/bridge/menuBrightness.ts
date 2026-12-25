import { ref } from 'vue'
import { serializeBrightness, validBrightness as percent, restoreBrightness, saveRestoreBrightness, clearRestoreBrightness, finishBrightnessCleanup, brightnessRecoveryPresence } from './brightnessRestore'
import { invoke } from './ipc'
import { captureSharedPowerPublicationPermit } from './powerLifecycleState'
import { onPowerSourceNotification } from './powerSource'
import { getPolicyGame, isPolicyGameCurrent, subscribePolicyGameReadiness, subscribePolicyGameStatus } from './gamePolicyTarget'
import { captureGameCustomProfileTarget } from './gameCustomProfileTarget'
import { getSettingsGeneration, onSettingsCacheCleared } from './settingsRepository'
import { loadGameCustomConfig, onGameCustomConfigChanged, patchGameCustomProfile } from './performanceSchedule'

type Level = { ok: boolean; value: number; source: 'ac' | 'dc'; preferenceSaved?: boolean }
type View = Level & { dedicated: boolean; identity: string; operation: string; profileValue: number | null }
export const brightnessView = ref<View>()
export const brightnessBusy = ref(false)
export const brightnessDraft = ref(0)
let epoch = 0, visible = 0
let observedProfile = ''
let retry: ReturnType<typeof setTimeout> | undefined
// A fresh read proves the plan value, not PowerSetActiveScheme success.
// A recovered journal may outlive its renderer. Trust an unchanged override
// only after this instance has confirmed it on the same supply.
const confirmedOverride: Partial<Record<Level['source'], number>> = {}
function cancelRestoreRetry() {
  if (retry !== undefined) clearTimeout(retry)
  retry = undefined
}
function profileKey(entry?: {enabled: boolean; menuBrightness?: number}) {
  return JSON.stringify([target(), entry?.enabled, percent(entry?.menuBrightness) ? entry.menuBrightness : null])
}

function target() {
  const game = getPolicyGame()
  return game && captureGameCustomProfileTarget(game, getSettingsGeneration())
}

// With no game there is no profile target to carry the settings generation.
// A global slider opened before reset must not save into the next document.
function brightnessIdentity(game = target()) {
  return JSON.stringify(game ?? { generation: getSettingsGeneration() })
}

// The plan is the global setting. Journal its original value before the first
// override, including across direct game switches and renderer restarts.
type BrightnessRetry = { source: Level['source']; prior: number; target: number; base: number; override: number | undefined; journal?: 'create' | 'verify' }
type QueuedRetry = { request: BrightnessRetry | 'restore'; ownsContext: () => boolean }
function reconcile(edit?: { view: View; value: number }, retrying?: QueuedRetry) {
  cancelRestoreRetry()
  const ticket = ++epoch
  let canRetry: QueuedRetry['ownsContext'] | undefined
  let retryRequest: BrightnessRetry | 'restore' = 'restore'
  brightnessBusy.value = true
  return serializeBrightness(async () => {
    if (ticket !== epoch) return
    // A boot write may have held the shared queue since the timer fired.
    // Verify the original operation and target before acquiring a new permit.
    if (retrying && !retrying.ownsContext()) return
    const power = captureSharedPowerPublicationPermit()
    const game = target()
    const identity = brightnessIdentity(game)
    // An automatic no-game read can still owe the plan its journaled value.
    // It has no profile edit to carry over and never saves a global preference.
    const restoringPlan = !game && !edit
    const ownsTarget = () => isPolicyGameCurrent() &&
      (restoringPlan ? !target() : identity === brightnessIdentity())
    const current = () => ticket === epoch && power?.current() && ownsTarget()
    if (!power || !current()) throw Error()
    // A metadata-only publication retires this IPC, not the obligation to
    // restore brightness. Only a fresh automatic read may use the new permit.
    const retryCurrent = () => ownsTarget() &&
      captureSharedPowerPublicationPermit()?.operationKey === power.operationKey
    let readable = true
    const entry = game?.exe && game.pid && game.processCreated
      ? await loadGameCustomConfig('read-only', { requireReady: true, displayCurrent: current })
          .then(config => config.entries[game.exe]).catch(() => { readable = false; return undefined })
      : undefined
    if (!current()) {
      if (!edit) canRetry = retryCurrent
      throw Error()
    }
    observedProfile = readable ? profileKey(entry) : ''
    const dedicated = entry?.enabled === true
    const profileValue = percent(entry?.menuBrightness) ? entry.menuBrightness : null
    const override = dedicated && profileValue !== null ? profileValue : undefined
    // Game exit may be the last notification. Share the existing one-shot
    // retry for pre-write journal reads only; never replay a slider edit.
    const journalUnavailable = () => { if (!edit) canRetry = retryCurrent }
    const recovery = brightnessRecoveryPresence(journalUnavailable)
    if (!edit && override === undefined) {
      if (recovery.ac || recovery.dc) canRetry = retryCurrent
      else if (!visible) {
        if (readable) return
        // No journal to restore. Retry only the profile read, not an old value.
        canRetry = retryCurrent
        throw Error()
      }
    }
    const request = (args = {}) => invoke<Level>('game.menuLevel', {
      action: 'display.brightness', ...power.wire, ...args,
    }, { timeoutMs: 3000 })
    // The active plan can still be unavailable on the first read after wake.
    // Retry the read once, never replay a slider edit or use a malformed level.
    if (!edit && override !== undefined) canRetry = retryCurrent
    const level = await request()
    if (!current() || level?.ok !== true) throw Error()
    canRetry = undefined
    if (!percent(level.value) || !['ac','dc'].includes(level.source)) throw Error()
    finishBrightnessCleanup(level.source)
    const saved = restoreBrightness(level.source, journalUnavailable)
    // A peer can finish restoring the plan while its old level is in flight.
    // Never journal that temporary value, or consume a newly created override.
    if (recovery[level.source] !== (saved !== undefined)) {
      if (!edit && override !== undefined) canRetry = retryCurrent
      throw Error()
    }
    const base = saved ?? level.value
    const retryOverride = retrying?.request !== 'restore' ? retrying?.request : undefined
    if (retryOverride) {
      // No plan write was sent if the journal failed. A changed plan or a
      // peer's journal must not be mistaken for our own partial activation.
      const expectedSaved = retryOverride.journal === 'create' ? undefined : retryOverride.base
      if (level.source !== retryOverride.source || saved !== expectedSaved || override !== retryOverride.override ||
          (level.value !== retryOverride.prior && (retryOverride.journal !== undefined || level.value !== retryOverride.target))) throw Error()
    }
    const operation = power.operationKey
    if (edit) {
      const old = edit.view
      // A global view is published only after restoration. A new same-side
      // journal supersedes this slider even if the plan still reads the same.
      if (!dedicated && saved !== undefined) throw Error()
      if (!readable || old.identity !== identity || old.operation !== operation || old.dedicated !== dedicated ||
          old.source !== level.source || old.value !== level.value || old.profileValue !== profileValue || !percent(edit.value)) throw Error()
      if (dedicated && game && entry?.menuBrightness !== edit.value) {
        // The successful save publishes a change and queues a fresh reconciliation.
        await patchGameCustomProfile(game, { menuBrightness: edit.value }, undefined,
          { expectedEnabled: true, expectedBrightness: profileValue, admit: () => !!current() })
        return true
      }
    }
    const value = edit?.value ?? override ?? base
    if (override !== undefined && saved === undefined) {
      saveRestoreBrightness(level.source, base, journal => {
        if (edit) return
        canRetry = retryCurrent
        retryRequest = { source: level.source, prior: level.value, target: value, base, override, journal }
      })
    }
    // The plan value can be stored even if Windows failed to activate the plan.
    const needsActivation = override !== undefined && saved !== undefined && confirmedOverride[level.source] !== value
    // A matching plan does not prove activation or the boot preference.
    // Only a fresh explicit global commit can confirm both after a partial save.
    const rememberGlobalBrightness = !!edit && !dedicated
    if (rememberGlobalBrightness || value !== level.value || retryOverride || needsActivation || (override === undefined && saved !== undefined)) {
      if (!current()) throw Error()
      // A failed restore has the same ownership constraints as an override.
      if (!edit && (override !== undefined || saved !== undefined)) {
        canRetry = retryCurrent
        retryRequest = { source: level.source, prior: level.value, target: value, base, override }
      }
      delete confirmedOverride[level.source]
      // A restoration is not an ordinary global edit, even when the game
      // has already exited and the current profile is no longer dedicated.
      const result = await request({ value, source: level.source, expected: level.value, expiresAt: Date.now()+2500,
        ...(rememberGlobalBrightness ? { rememberGlobalBrightness: true } : {}) })
      if (!current() || result?.ok !== true || result.source !== level.source || result.value !== value ||
          (rememberGlobalBrightness && (result.preferenceSaved !== true || restoreBrightness(level.source) !== undefined))) throw Error()
      canRetry = undefined
    }
    if (override !== undefined) confirmedOverride[level.source] = value
    else {
      delete confirmedOverride[level.source]
      if (saved !== undefined) {
        // Another renderer may have saved a new global value during IPC.
        // Never consume its journal with the old ACK. The single retry
        // remains bound to this supply, the new base and the observed plan.
        const latest = clearRestoreBrightness(level.source, saved)
        if (latest !== undefined) {
          if (!edit) {
            canRetry = retryCurrent
            retryRequest = { source: level.source, prior: value, target: latest, base: latest, override: undefined }
          }
          throw Error()
        }
      }
    }
    if (!readable) {
      // Global fallback succeeded. A transient profile failure may be the only
      // event for this game, so allow one fresh read even with the menu closed.
      if (!edit) {
        canRetry = retryCurrent
        retryRequest = 'restore'
      }
      throw Error()
    }
    if (game && (!game.exe || !game.pid || !game.processCreated)) throw Error()
    brightnessDraft.value = value
    brightnessView.value = { ...level, value, identity: brightnessIdentity(game), operation, dedicated, profileValue }
    return true
  }).catch(() => {
    if (ticket !== epoch) return
    brightnessView.value = undefined
    // Re-read the profile and power plan on the single automatic retry.
    const ownsContext = canRetry
    if (!retrying && ownsContext?.()) {
      retry = setTimeout(() => {
        if (ticket === epoch && ownsContext()) void reconcile(undefined, { request: retryRequest, ownsContext })
      }, 1000)
    }
  }).finally(() => {
    if (ticket === epoch) brightnessBusy.value = false
  })
}

export function brightnessEditScope() {
  const view = brightnessView.value
  if (!visible || !view || brightnessBusy.value || !isPolicyGameCurrent() ||
      view.identity !== brightnessIdentity() || view.operation !== captureSharedPowerPublicationPermit()?.operationKey) return
  return String(epoch)
}
export function cancelBrightnessEdit() {
  if (brightnessView.value) brightnessDraft.value = brightnessView.value.value
}
export function commitBrightness(value: number) {
  const view = brightnessView.value
  if (visible && view && !brightnessBusy.value) return reconcile({ view, value })
}
export function refreshBrightness() { return reconcile() }
export function showBrightness(refreshOnOpen = true) {
  if (++visible === 1) {
    brightnessView.value = undefined
    if (refreshOnOpen) void reconcile()
  }
  let closed = false
  return () => { if (!closed) { closed = true; --visible } }
}
export function startMenuBrightness() {
  const refresh = () => { void reconcile() }
  const stops = [
    // Retire the stale slider without cancelling a journaled restoration or
    // triggering a hardware write as a side effect of clearing the cache.
    onSettingsCacheCleared(() => { brightnessView.value = undefined }),
    subscribePolicyGameStatus(refresh),
    subscribePolicyGameReadiness(refresh),
    onGameCustomConfigChanged(config => {
      const game = target()
      if (game && observedProfile !== profileKey(config.entries[game.exe])) refresh()
    }),
    onPowerSourceNotification('settled', refresh),
  ]
  return () => { ++epoch; cancelRestoreRetry(); stops.forEach(stop => stop()) }
}
