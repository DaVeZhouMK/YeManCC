import { reactive, watch } from 'vue'
import { presentationText } from './status'

const key = 'ymcc.appearance.v1'
function read(raw: string | null) {
  let data
  try { data = JSON.parse(raw || '{}') } catch { /* use defaults */ }
  return {
    // Keep the retired XL preference at the largest available size.
    size: data?.size === 120 ? 110 : [90, 110].includes(data?.size) ? data.size : 100,
    font: [1, 2].includes(data?.font) ? data.font : 0,
    lang: data?.lang === 'ja' ? 'ja' : data?.lang === 'en' ? 'en' : 'zh-CN',
  }
}
function stored() {
  try { return localStorage.getItem(key) } catch { return null }
}
export const prefs = reactive(read(stored()))
export function monitorLocale() {
  return prefs.lang === 'ja' ? 'ja' : prefs.lang === 'en' ? 'en' : 'zh-CN'
}
// The dedicated HUD is a read-only peer. Do not start the settings writer there.
export function followMonitorLocale() {
  const sync = (event: StorageEvent) => {
    if (event.key === key || event.key === null) prefs.lang = read(stored()).lang
  }
  window.addEventListener('storage', sync)
  prefs.lang = read(stored()).lang
  return () => window.removeEventListener('storage', sync)
}
export function applyAppearance() {
  const root = document.documentElement
  watch(prefs, ({size, font, lang}) => {
    root.lang = lang
    root.style.setProperty('--text-factor', String(size / 100))
    root.toggleAttribute('data-face', !!font)
    const mincho=lang==='ja' ? '"YMCC Mincho JP","Yu Mincho","YMCC Mincho SC"' : '"YMCC Mincho SC","YMCC Mincho JP","Yu Mincho"'
    root.style.setProperty('--face', font === 1 ? 'DengXian, "Yu Gothic UI", Arial, sans-serif' : mincho+', "Noto Serif CJK SC", serif')
  }, {immediate: true})
  // A peer editor must not recreate a reset key or echo stale preferences.
  let syncing = false
  watch(prefs, value => {
    if (syncing) return
    try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* session only */ }
  }, { flush: 'sync' })
  window.addEventListener('storage', event => {
    if (event.key !== key && event.key !== null) return
    let raw: string | null
    try {
      if (event.storageArea !== localStorage) return
      // Another edit can already have superseded this queued notification.
      raw = localStorage.getItem(key)
    } catch { return }
    syncing = true
    try { Object.assign(prefs, read(raw)) } finally { syncing = false }
  })
}

// Only displayed text passes here. Never change the model, IDs or IPC payloads.
export function uiText<T>(value: T): T | string {
  return presentationText(value, prefs.lang === 'ja' ? 'ja' : prefs.lang === 'en')
}
