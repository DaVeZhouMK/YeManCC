import { reactive, watch } from 'vue'
import english from './en.json'
import { englishStatus } from './status'

const key = 'ymcc.appearance.v1'
function read(raw: string | null) {
  let data
  try { data = JSON.parse(raw || '{}') } catch { /* use defaults */ }
  return {
    // Keep the retired XL preference at the largest available size.
    size: data?.size === 120 ? 110 : [90, 110].includes(data?.size) ? data.size : 100,
    font: [1, 2].includes(data?.font) ? data.font : 0,
    lang: data?.lang === 'en' ? 'en' : 'zh-CN',
  }
}
function stored() {
  try { return localStorage.getItem(key) } catch { return null }
}
export const prefs = reactive(read(stored()))
export function applyAppearance() {
  const root = document.documentElement
  watch(prefs, ({size, font, lang}) => {
    root.lang = lang
    root.style.setProperty('--text-factor', String(size / 100))
    root.toggleAttribute('data-face', !!font)
    root.style.setProperty('--face', font === 1 ? 'DengXian, Arial, sans-serif' : 'Georgia, SimSun, serif')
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
const labels: Record<string,string> = english
export function uiText<T>(value: T): T | string {
  if (typeof value !== 'string' || !/[\u3400-\u9fff]/.test(value) || prefs.lang !== 'en') return value
  const clean = value.trim()
  if (labels[clean]) return value.replace(clean, () => labels[clean])
  if (/[/\\].*\.[a-z0-9]{2,5}$/i.test(clean)) return value
  const status = englishStatus(clean)
  if (status !== undefined) return value.replace(clean, () => status)
  return value.replace(/[\u3400-\u9fff]+/g, word => labels[word] || word)
}
