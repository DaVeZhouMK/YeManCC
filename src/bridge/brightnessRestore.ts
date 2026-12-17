// Both boot modes and the Y menu use the same AC/DC power-plan values.
type Side = 'ac' | 'dc'
const key = (side: Side) => 'ymcc.menu.brightness.restore.v1:' + side
let tail = Promise.resolve()

export function serializeBrightness<T>(work: () => Promise<T>): Promise<T> {
  const result = tail.then(work)
  tail = result.then(() => {}, () => {})
  return result
}

export function validBrightness(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100
}

// Undefined means no override. Corrupt recovery data must never fall through
// to a temporary game value or a manufactured default.
export function restoreBrightness(side: Side): number | undefined {
  const raw = localStorage.getItem(key(side))
  if (raw === null) return undefined
  const value: unknown = JSON.parse(raw)
  if (!validBrightness(value)) throw Error('全局亮度恢复记录无效')
  return value
}

export function saveRestoreBrightness(side: Side, value: number) {
  if (!validBrightness(value)) throw Error('亮度范围无效')
  localStorage.setItem(key(side), JSON.stringify(value))
  if (restoreBrightness(side) !== value) throw Error('全局亮度恢复记录未确认')
}

export function clearRestoreBrightness(side: Side) {
  localStorage.removeItem(key(side))
}

export function hasRestoreBrightness() {
  return localStorage.getItem(key('ac')) !== null || localStorage.getItem(key('dc')) !== null
}
