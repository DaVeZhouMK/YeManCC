// Both boot modes and the Y menu use the same AC/DC power-plan values.
type Side = 'ac' | 'dc'
const key = (side: Side) => 'ymcc.menu.brightness.restore.v1:' + side
// Used only if deletion fails after the plan acknowledged a restore. Keep the
// existing key so a later game replaces the marker with a normal numeric value.
const restored = '"ymcc:brightness-restored:v1"'
const hasRecord = (raw: string | null) => raw !== null && raw !== restored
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
export function restoreBrightness(side: Side, onUnavailable?: () => void): number | undefined {
  const value = readRecord(side, onUnavailable)
  if (value !== undefined && pendingRemoval[side] === value)
    throw Error('全局亮度恢复记录尚未清除')
  delete pendingRemoval[side]
  return value
}

// Only storage access failures may request a fresh read. Invalid data and
// unconfirmed cleanup must not turn into an automatic brightness command.
function readRaw(side: Side, onUnavailable?: () => void) {
  try { return localStorage.getItem(key(side)) }
  catch (error) { onUnavailable?.(); throw error }
}

function readRecord(side: Side, onUnavailable?: () => void): number | undefined {
  const raw = readRaw(side, onUnavailable)
  if (raw === null || raw === restored) return undefined
  // The writer stores whole decimal percentages. Check the original text:
  // JSON.parse would round e.g. 1e-400 to a valid zero-brightness request.
  const match = /^[ \t\r\n]*(0|[1-9][0-9]{0,2})[ \t\r\n]*$/.exec(raw)
  if (!match) throw Error('全局亮度恢复记录无效')
  const value = Number(match[1])
  if (!validBrightness(value)) throw Error('全局亮度恢复记录无效')
  return value
}

export function saveRestoreBrightness(side: Side, value: number, onUnavailable?: (stage: 'create' | 'verify') => void) {
  if (!validBrightness(value)) throw Error('亮度范围无效')
  try { localStorage.setItem(key(side), JSON.stringify(value)) }
  catch (error) { onUnavailable?.('create'); throw error }
  delete pendingRemoval[side]
  if (restoreBrightness(side, () => onUnavailable?.('verify')) !== value) throw Error('全局亮度恢复记录未确认')
}

// The plan was restored, but storage may still contain its old record. Never
// use a completed restore as a new brightness request in this renderer.
const pendingRemoval: Partial<Record<Side, number>> = {}

export function clearRestoreBrightness(side: Side, expected: number): number | undefined {
  if (!validBrightness(expected)) throw Error('亮度范围无效')
  const resuming = pendingRemoval[side] === expected
  pendingRemoval[side] = expected
  const current = readRecord(side)
  if (current !== expected) {
    delete pendingRemoval[side]
    // A peer consumed the journal while our hardware ACK was outstanding.
    if (!resuming && current === undefined) throw Error('全局亮度恢复记录已变化')
    return current
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    try { localStorage.removeItem(key(side)) } catch { /* read back before retrying */ }
    const remaining = readRecord(side)
    if (remaining !== expected) {
      delete pendingRemoval[side]
      return remaining
    }
  }
  // Some stores reject removal but still allow replacement. A fresh renderer
  // must not replay the old number after a later global edit. If both fail,
  // retain the in-memory guard rather than claiming cleanup succeeded.
  try { localStorage.setItem(key(side), restored) } catch { /* verify below */ }
  const remaining = readRecord(side)
  if (remaining === expected) throw Error('全局亮度已恢复，但恢复记录未清除')
  delete pendingRemoval[side]
  return remaining
}

export function finishBrightnessCleanup(side: Side) {
  const expected = pendingRemoval[side]
  if (expected === undefined) return
  clearRestoreBrightness(side, expected)
}

// Supply is known only after the plan read. Observe presence on both sides
// without parsing (or trusting) an inactive side's recovery value.
export function brightnessRecoveryPresence(onUnavailable?: () => void) {
  return { ac: hasRecord(readRaw('ac', onUnavailable)), dc: hasRecord(readRaw('dc', onUnavailable)) }
}
