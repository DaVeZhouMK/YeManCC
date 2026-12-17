import { ref } from 'vue'
import { serializeBrightness, validBrightness as percent, restoreBrightness, saveRestoreBrightness, clearRestoreBrightness, hasRestoreBrightness } from './brightnessRestore'
import { invoke } from './ipc'
import { captureSharedPowerPublicationPermit } from './powerLifecycleState'
import { onPowerSourceNotification } from './powerSource'
import { getPolicyGame, isPolicyGameCurrent, subscribePolicyGameReadiness, subscribePolicyGameStatus } from './gamePolicyTarget'
import { captureGameCustomProfileTarget } from './gameCustomProfileTarget'
import { getSettingsGeneration } from './settingsRepository'
import { loadGameCustomConfig, onGameCustomConfigChanged, patchGameCustomProfile } from './performanceSchedule'

type Level = { ok: boolean; value: number; source: 'ac' | 'dc' }
type View = Level & { dedicated: boolean; identity: string; operation: string; profileValue: number | null }
export const brightnessView = ref<View>()
export const brightnessBusy = ref(false)
export const brightnessDraft = ref(0)
let epoch = 0, visible = false
let observedProfile = ''
let retry: ReturnType<typeof setTimeout> | undefined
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

// The plan is the global setting. Journal its original value before the first
// override, including across direct game switches and renderer restarts.
function reconcile(edit?: { view: View; value: number }, retrying = false) {
  cancelRestoreRetry()
  const ticket = ++epoch
  let canRetryRestore: (() => boolean | undefined) | undefined
  brightnessBusy.value = true
  return serializeBrightness(async () => {
    if (ticket !== epoch) return
    const power = captureSharedPowerPublicationPermit()
    const game = target()
    const identity = JSON.stringify(game)
    const current = () => ticket === epoch && power?.current() && isPolicyGameCurrent() && identity === JSON.stringify(target())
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
      if (hasRestoreBrightness()) canRetryRestore = current
      else if (!visible) return
    }
    const request = (args = {}) => invoke<Level>('game.menuLevel', {
      action: 'display.brightness', ...power.wire, ...args,
    }, { timeoutMs: 3000 })
    const level = await request()
    if (!current() || level?.ok !== true || !percent(level.value) || !['ac','dc'].includes(level.source)) throw Error()
    // Invalid or absent global data is not a transient device failure.
    canRetryRestore = undefined
    const saved = restoreBrightness(level.source)
    const base = saved ?? level.value
    const operation = power.operationKey
    if (edit) {
      const old = edit.view
      if (!readable || old.identity !== identity || old.operation !== operation || old.dedicated !== dedicated ||
          old.source !== level.source || old.value !== level.value || old.profileValue !== profileValue || !percent(edit.value)) throw Error()
      if (dedicated && game && entry?.menuBrightness !== edit.value) {
        // The successful save publishes a change and queues a fresh reconciliation.
        await patchGameCustomProfile(game, { menuBrightness: edit.value }, undefined,
          { expectedEnabled: true, expectedBrightness: profileValue, admit: () => !!current() })
        return
      }
    }
    const value = edit?.value ?? override ?? base
    if (override !== undefined && saved === undefined) saveRestoreBrightness(level.source, base)
    if (value !== level.value || (override === undefined && saved !== undefined)) {
      if (!current()) throw Error()
      if (!edit && override === undefined && saved !== undefined) canRetryRestore = current
      const result = await request({ value, source: level.source, expected: level.value, expiresAt: Date.now()+2500 })
      if (!current() || result?.ok !== true || result.source !== level.source || result.value !== value) throw Error()
      canRetryRestore = undefined
    }
    if (override === undefined && saved !== undefined) clearRestoreBrightness(level.source)
    if (!readable || (game && (!game.exe || !game.pid || !game.processCreated))) throw Error()
    brightnessDraft.value = value
    brightnessView.value = { ...level, value, identity, operation, dedicated, profileValue }
  }).catch(() => {
    if (ticket !== epoch) return
    brightnessView.value = undefined
    // Both game exit and a direct switch to a game without an override can
    // need a restore. Re-read the current profile and plan on the single retry.
    const current = canRetryRestore
    if (!retrying && current?.()) {
      retry = setTimeout(() => {
        if (current()) void reconcile(undefined, true)
      }, 1000)
    }
  }).finally(() => {
    if (ticket === epoch) brightnessBusy.value = false
  })
}

export function brightnessEditScope() {
  const view = brightnessView.value
  if (!visible || !view || brightnessBusy.value || !isPolicyGameCurrent() ||
      view.identity !== JSON.stringify(target()) || view.operation !== captureSharedPowerPublicationPermit()?.operationKey) return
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
export function showBrightness() {
  visible = true
  brightnessView.value = undefined
  void reconcile()
  return () => { visible = false }
}
export function startMenuBrightness() {
  const refresh = () => { void reconcile() }
  const stops = [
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
