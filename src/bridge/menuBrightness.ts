import { ref } from 'vue'
import { serializeBrightness, validBrightness as percent, restoreBrightness, saveRestoreBrightness, clearRestoreBrightness, hasRestoreBrightness } from './brightnessRestore'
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
type BrightnessRetry = { source: Level['source']; prior: number; target: number; base: number; override: number | undefined }
function reconcile(edit?: { view: View; value: number }, retrying?: BrightnessRetry | 'restore') {
  cancelRestoreRetry()
  const ticket = ++epoch
  let canRetry: (() => boolean | undefined) | undefined
  let retryRequest: BrightnessRetry | 'restore' = 'restore'
  brightnessBusy.value = true
  return serializeBrightness(async () => {
    if (ticket !== epoch) return
    const power = captureSharedPowerPublicationPermit()
    const game = target()
    const identity = brightnessIdentity(game)
    // An automatic no-game read can still owe the plan its journaled value.
    // It has no profile edit to carry over and never saves a global preference.
    const restoringPlan = !game && !edit
    const current = () => ticket === epoch && power?.current() && isPolicyGameCurrent() &&
      (restoringPlan ? !target() : identity === brightnessIdentity())
    if (!power || !current()) throw Error()
    let readable = true
    const entry = game?.exe && game.pid && game.processCreated
      ? await loadGameCustomConfig('read-only', { requireReady: true, displayCurrent: current })
          .then(config => config.entries[game.exe]).catch(() => { readable = false; return undefined })
      : undefined
    if (!current()) throw Error()
    observedProfile = readable ? profileKey(entry) : ''
    const dedicated = entry?.enabled === true
    const profileValue = percent(entry?.menuBrightness) ? entry.menuBrightness : null
    const override = dedicated && profileValue !== null ? profileValue : undefined
    if (!edit && override === undefined) {
      if (hasRestoreBrightness()) canRetry = current
      else if (!visible) {
        if (readable) return
        // No journal to restore. Retry only the profile read, not an old value.
        canRetry = current
        throw Error()
      }
    }
    const request = (args = {}) => invoke<Level>('game.menuLevel', {
      action: 'display.brightness', ...power.wire, ...args,
    }, { timeoutMs: 3000 })
    // The active plan can still be unavailable on the first read after wake.
    // Retry the read once, never replay a slider edit or use a malformed level.
    if (!edit && override !== undefined) canRetry = current
    const level = await request()
    if (!current() || level?.ok !== true) throw Error()
    canRetry = undefined
    if (!percent(level.value) || !['ac','dc'].includes(level.source)) throw Error()
    const saved = restoreBrightness(level.source)
    const base = saved ?? level.value
    const retryOverride = retrying && retrying !== 'restore' ? retrying : undefined
    if (retryOverride && (level.source !== retryOverride.source || saved !== retryOverride.base ||
        override !== retryOverride.override || (level.value !== retryOverride.prior && level.value !== retryOverride.target))) throw Error()
    const operation = power.operationKey
    if (edit) {
      const old = edit.view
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
    if (override !== undefined && saved === undefined) saveRestoreBrightness(level.source, base)
    // The plan value can be stored even if Windows failed to activate the plan.
    const needsActivation = override !== undefined && saved !== undefined && confirmedOverride[level.source] !== value
    // A matching plan does not prove activation or the boot preference.
    // Only a fresh explicit global commit can confirm both after a partial save.
    const rememberGlobalBrightness = !!edit && !dedicated
    if (rememberGlobalBrightness || value !== level.value || retryOverride || needsActivation || (override === undefined && saved !== undefined)) {
      if (!current()) throw Error()
      // A failed restore has the same ownership constraints as an override.
      if (!edit && (override !== undefined || saved !== undefined)) {
        canRetry = current
        retryRequest = { source: level.source, prior: level.value, target: value, base, override }
      }
      delete confirmedOverride[level.source]
      // A restoration is not an ordinary global edit, even when the game
      // has already exited and the current profile is no longer dedicated.
      const result = await request({ value, source: level.source, expected: level.value, expiresAt: Date.now()+2500,
        ...(rememberGlobalBrightness ? { rememberGlobalBrightness: true } : {}) })
      if (!current() || result?.ok !== true || result.source !== level.source || result.value !== value ||
          (rememberGlobalBrightness && result.preferenceSaved !== true)) throw Error()
      canRetry = undefined
    }
    if (override !== undefined) confirmedOverride[level.source] = value
    else {
      delete confirmedOverride[level.source]
      if (saved !== undefined) clearRestoreBrightness(level.source)
    }
    if (!readable) {
      // Global fallback succeeded. A transient profile failure may be the only
      // event for this game, so allow one fresh read even with the menu closed.
      if (!edit) {
        canRetry = current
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
    const current = canRetry
    if (!retrying && current?.()) {
      retry = setTimeout(() => {
        if (current()) void reconcile(undefined, retryRequest)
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
