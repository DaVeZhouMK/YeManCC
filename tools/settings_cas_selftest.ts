import { evaluateInputCas, evaluateInputCasWrite, normalizeSettings, type InputSettingsSnapshot } from '../src/bridge/settingsRepository';

// Absent preferences use the new default. Damaged saved backends follow Native's fallback.
for (const [gamepad, mode, backend] of [
  [{}, 'auto', 'ymcc'],
  [{ mouseMode: 'off', mouseBackend: 'joyxoff' }, 'off', 'joyxoff'],
  [{ mouseMode: 'on', mouseBackend: 'gamebar' }, 'on', 'gamebar'],
  [{ mouseMode: 'auto', mouseBackend: 'steam' }, 'auto', 'steam'],
  [{ mouseBackend: null }, 'auto', 'joyxoff'],
  [{ mouseBackend: false }, 'auto', 'joyxoff'],
  [{ mouseBackend: 1 }, 'auto', 'joyxoff'],
  [{ mouseBackend: [] }, 'auto', 'joyxoff'],
  [{ mouseMode: null, mouseBackend: {} }, 'off', 'joyxoff'],
] as const) {
  const normalized = normalizeSettings({ gamepad }).gamepad;
  if (normalized.mouseMode !== mode || normalized.mouseBackend !== backend)
    throw new Error(`mouse preference normalization disagrees with startup: ${JSON.stringify(gamepad)}`);
}

console.log('settings mouse preferences: PASS (9 cases)');

// Missing/invalid timeout choices default on; explicit false survives normalization and partial merges.
for (const value of [undefined, false, true, null, 'true', 1]) {
  const sleep = { pauseGameOnSleep: false, retryOnEntryFailure: false, retryOnNonUserWake: true, ...(value === undefined ? {} : { retryOnSleepTimeout: value }) };
  const normalized = normalizeSettings({ sleep });
  if (normalized.sleep.retryOnSleepTimeout !== (value !== false) || normalized.sleep.retryOnEntryFailure !== false || normalized.sleep.retryOnNonUserWake !== true || normalized.sleep.pauseGameOnSleep !== false)
    throw new Error('sleep timeout defaults or explicit legacy retry choices changed');
  if (normalizeSettings(normalized).sleep.retryOnSleepTimeout !== (value !== false)) throw new Error('sleep timeout round trip changed');
}

// Automatic wake scanning inherits the old choice once, then stays independent.
for (const [sleep, expected] of [
  [{}, true],
  [{ sleepPowerPlanOptimizationEnabled: false }, false],
  [{ sleepPowerPlanOptimizationEnabled: true }, true],
  [{ sleepPowerPlanOptimizationEnabled: false, staticWakeAutoScanEnabled: true }, true],
  [{ sleepPowerPlanOptimizationEnabled: true, staticWakeAutoScanEnabled: false }, false],
] as const) {
  const first = normalizeSettings({ sleep });
  if (first.sleep.staticWakeAutoScanEnabled !== expected || normalizeSettings(first).sleep.staticWakeAutoScanEnabled !== expected)
    throw new Error('automatic wake scan migration changed saved intent');
}

const normalized = normalizeSettings({ input: { outputTarget: { persona: 'invalid', buttonMappingEnabled: 1 }, buttonMapping: { profileId: '' }, gyroMotion: { outputMode: 'invalid' } } });
// A13 同步（2026-09-20）：旧断言写 0 与当前实现对不上。此处更新为 1 的**依据是
// 三层一致性**（属"当前实现自洽"证据，193 §2 P2 第 4 条明确：一致性不自动等于历史设计
// 批准，故本用例只声明"默认值三层一致"，不主张设计批准）：
//   · settingsRepository DEFAULTS `innerDeadzone: 1`（settingsRepository.ts:256）；
//   · normalize/clamp 缺省回退 `finite(motion.innerDeadzone, 1, 0, 25)`（:407）——
//     注意 0 仍在合法区间内，只是**不是默认值**；
//   · native 读取回退 `readNumber(motion, "innerDeadzone", 1.0)`（main.cpp:6727）。
// 若将来三层中任意一层改变默认值，下面的断言会失败。
if (normalized.input.outputTarget.persona !== 'disabled' || normalized.input.outputTarget.buttonMappingEnabled !== false || normalized.input.buttonMapping.profileId !== 'default' || normalized.input.gyroMotion.outputMode !== 'disabled' || normalized.input.gyroMotion.calibrationId !== null || normalized.input.gyroMotion.motionInput !== 'local-space' || normalized.input.gyroMotion.motionMode !== 'off' || normalized.input.gyroMotion.gyroWeight !== 1.8 || normalized.input.gyroMotion.gyroMultiplier !== 1 || normalized.input.gyroMotion.motionSensitivityX !== 1.5 || normalized.input.gyroMotion.innerDeadzone !== 1 || normalized.input.gyroMotion.outerDeadzone !== 0 || normalized.input.gyroMotion.outputShape !== 'default') throw new Error('input default normalization failed');
const bounded = normalizeSettings({ input: { gyroMotion: { motionInput: 'bad', motionMode: 'bad', gyroMultiplier: 99, accelerometerMultiplier: -1, gyroThreshold: 1, motionSensitivityX: 9, motionSensitivityY: 0, gyroWeight: 99, velocityMode: 'bad', velocityScale: -2, innerDeadzone: 99, outerDeadzone: -4, outputShape: 'bad', axisOrder: 'bad', futureField: { keep: true } } } });
if (bounded.input.gyroMotion.motionInput !== 'local-space' || bounded.input.gyroMotion.motionMode !== 'off' || bounded.input.gyroMotion.gyroMultiplier !== 3 || bounded.input.gyroMotion.accelerometerMultiplier !== 0.1 || bounded.input.gyroMotion.gyroThreshold !== 124 || bounded.input.gyroMotion.motionSensitivityX !== 3 || bounded.input.gyroMotion.motionSensitivityY !== 0.1 || bounded.input.gyroMotion.gyroWeight !== 3 || bounded.input.gyroMotion.velocityMode !== 'default' || bounded.input.gyroMotion.velocityScale !== 0 || bounded.input.gyroMotion.innerDeadzone !== 25 || bounded.input.gyroMotion.outerDeadzone !== 0 || bounded.input.gyroMotion.outputShape !== 'default' || !bounded.input.gyroMotion.futureField.keep) throw new Error('HC motion parameter bounds or unknown-field retention failed');
// axisOrder is not an HC semantic (T22-BUS-P75) and must never survive normalization.
if ('axisOrder' in bounded.input.gyroMotion) throw new Error('dead axisOrder field must be dropped by normalization');
if ('axisMatrix' in bounded.input.gyroMotion) throw new Error('dead axisMatrix field must be dropped by normalization');
// deadzone is a legacy alias of innerDeadzone (UI read fallback GyroMotionView.vue:258,
// write sync :318, normalize sync :370). Both directions must stay self-consistent.
const legacyAlias = normalizeSettings({ input: { gyroMotion: { deadzone: 12 } } });
if (legacyAlias.input.gyroMotion.innerDeadzone !== 12 || legacyAlias.input.gyroMotion.deadzone !== 12) throw new Error('legacy deadzone alias must promote to innerDeadzone');
const aliasSync = normalizeSettings({ input: { gyroMotion: { innerDeadzone: 18 } } });
if (aliasSync.input.gyroMotion.innerDeadzone !== 18 || aliasSync.input.gyroMotion.deadzone !== 18) throw new Error('normalize must keep deadzone alias synced to innerDeadzone');
const aliasClamped = normalizeSettings({ input: { gyroMotion: { deadzone: 99 } } });
if (aliasClamped.input.gyroMotion.innerDeadzone !== 25 || aliasClamped.input.gyroMotion.deadzone !== 25) throw new Error('legacy deadzone alias must be clamped with innerDeadzone range');
// Native consumes innerDeadzone only (main.cpp:5239); the alias is a UI/durable-schema compat shim, never a second semantic.
const thresholdAboveDefault = normalizeSettings({ input: { gyroMotion: { gyroThreshold: 2400 } } });
if (thresholdAboveDefault.input.gyroMotion.gyroThreshold !== 2400) throw new Error('HC gyro threshold was incorrectly capped at its default 2000 dps');
// outputMode default must match native read fallback (main.cpp:5172): an absent
// field normalizes to 'disabled' so an old snapshot cannot silently enable motion.
const absentOutputMode = normalizeSettings({ input: { gyroMotion: { enabled: true } } });
if (absentOutputMode.input.gyroMotion.outputMode !== 'disabled') throw new Error('absent outputMode must normalize to disabled (matches native fallback)');

// Frontend isolation defaults on; only an explicit false disables it.
for (const [value, expected] of [[undefined, true], [null, true], [true, true], [false, false], ['false', true]] as const) {
  const first = normalizeSettings({ input: { ownership: { frontendIsolationEnabled: value, externalControllerPriority: true, futureOwnership: { keep: 'yes' } } } });
  const roundTrip = normalizeSettings(JSON.parse(JSON.stringify(first))).input.ownership;
  if (first.input.ownership.frontendIsolationEnabled !== expected || roundTrip.frontendIsolationEnabled !== expected ||
      roundTrip.externalControllerPriority !== true || roundTrip.futureOwnership.keep !== 'yes')
    throw new Error('frontend isolation default/false round trip must retain external priority and unknown ownership');
}
if (normalizeSettings({}).input.ownership.frontendIsolationEnabled !== true)
  throw new Error('missing frontend isolation configuration must default on');
const isolationBase = normalizeSettings({ input: { revision: 4, ownership: { externalControllerPriority: true, futureOwnership: { keep: 'yes' } } } }).input;
const isolationOff = evaluateInputCas(isolationBase, 4, { ownership: { frontendIsolationEnabled: false } });
if (!isolationOff.ok || isolationOff.value.ownership.frontendIsolationEnabled !== false ||
    isolationOff.value.ownership.externalControllerPriority !== true || isolationOff.value.ownership.futureOwnership.keep !== 'yes')
  throw new Error('frontend isolation CAS must preserve external priority and unknown ownership');
const priorityOff = evaluateInputCas(isolationOff.value, isolationOff.value.revision, { ownership: { externalControllerPriority: false } });
if (!priorityOff.ok || priorityOff.value.ownership.frontendIsolationEnabled !== false ||
    priorityOff.value.ownership.externalControllerPriority !== false || priorityOff.value.ownership.futureOwnership.keep !== 'yes' ||
    normalizeSettings({ input: priorityOff.value }).input.ownership.frontendIsolationEnabled !== false)
  throw new Error('external priority CAS must preserve disabled frontend isolation and unknown ownership');

const current: InputSettingsSnapshot = {
  schemaVersion: 1, revision: 4, appliedRevision: null, appliedConfigHash: null, applyStatus: 'unknown',
  outputTarget: { persona: 'disabled', customFutureField: { keep: true } },
  buttonMapping: { rules: {} }, gyroMotion: { enabled: false },
  ownership: { mode: 'ymcc-semantic' }, diagnostics: { inputLoggingEnabled: false },
};
const stale = evaluateInputCas(current, 3, { outputTarget: { persona: 'xbox360' } });
if (stale.ok || stale.reason !== 'revision-conflict' || stale.value.outputTarget.persona !== 'disabled') throw new Error('stale revision was accepted');
const accepted = evaluateInputCas(current, 4, { outputTarget: { persona: 'xbox360' } });
if (!accepted.ok || accepted.revision !== 5 || accepted.value.outputTarget.persona !== 'xbox360' || !accepted.value.outputTarget.customFutureField.keep || accepted.value.appliedRevision !== null || accepted.value.applyStatus !== 'saved-pending' || !accepted.value.pendingConfigHash?.startsWith('sha256:') || accepted.value.hostAcknowledgedRevision !== null || accepted.value.hostAcknowledgedConfigHash !== null) throw new Error('CAS did not enter the T10 saved-pending state');
// Stored overlays, including matching-session data, cannot lock global/four-mode edits.
const legacyOverlay = { sessionId: 'same-session', identity: 'old-game', outputTarget: { persona: 'elite' }, gyroMotion: { enabled: true } };
for (const patch of [{ outputTarget: { persona: 'steamdeck' } }, { gyroMotion: { enabled: true } }, { gameOverride: legacyOverlay }]) {
  const legacyCurrent = { ...current, gameOverride: legacyOverlay };
  const saved = evaluateInputCas(legacyCurrent, current.revision, patch);
  if (!saved.ok || saved.value.gameOverride !== null || saved.value.applyStatus !== 'saved-pending' || saved.revision !== current.revision + 1) throw new Error('legacy overlay blocked global CAS or was resurrected');
  if (JSON.stringify(legacyCurrent.gameOverride) !== JSON.stringify(legacyOverlay)) throw new Error('global CAS mutated the old document');
  const staleOverlay = evaluateInputCas(legacyCurrent, current.revision - 1, patch);
  if (staleOverlay.ok || staleOverlay.reason !== 'revision-conflict') throw new Error('overlay retirement bypassed revision fencing');
}
const replay = evaluateInputCas(accepted.value, 4, { diagnostics: { inputLoggingEnabled: true } });
if (replay.ok) throw new Error('old revision replay was accepted');
const failedWrite = evaluateInputCasWrite(current, 4, { outputTarget: { persona: 'xbox360' } }, false);
if (failedWrite.ok || failedWrite.reason !== 'write-failed' || failedWrite.currentRevision !== 4 || failedWrite.value.revision !== 4 || failedWrite.value.outputTarget.persona !== 'disabled' || !failedWrite.value.outputTarget.customFutureField.keep) throw new Error('failed CAS write mutated memory or reported success');
const retryAfterFailure = evaluateInputCasWrite(current, 4, { outputTarget: { persona: 'xbox360' } }, true);
if (!retryAfterFailure.ok || retryAfterFailure.revision !== 5 || retryAfterFailure.value.outputTarget.persona !== 'xbox360') throw new Error('CAS retry after failed write was not accepted');

// GP-FAMILY-CAPABILITY-4 R1-2：OEM→虚拟背键映射（OemRearMapV1）前端保存链。
// 归一化契约（settingsRepository.ts:327-341）：仅保留 left/right/both/off（trim+小写），
// 丢弃非法字符串与非字符串；无有效项则删除字段（未配置 = 零行为变化）。
const rearKept = normalizeSettings({ input: { outputTarget: { persona: 'steamdeck', oemRearMap: { m1: 'LEFT', m2: ' right ', l4: 'both', r4: 'off' } } } });
if (rearKept.input.outputTarget.oemRearMap?.m1 !== 'left' || rearKept.input.outputTarget.oemRearMap?.m2 !== 'right' || rearKept.input.outputTarget.oemRearMap?.l4 !== 'both' || rearKept.input.outputTarget.oemRearMap?.r4 !== 'off') throw new Error('oemRearMap valid values must be trimmed and lowercased');
const rearDropped = normalizeSettings({ input: { outputTarget: { persona: 'steamdeck', oemRearMap: { m1: 'invalid', home: 5, guide: null, special: {} } } } });
if ('oemRearMap' in rearDropped.input.outputTarget) throw new Error('oemRearMap with only invalid/non-string entries must be deleted');
const rearNonObject = normalizeSettings({ input: { outputTarget: { persona: 'steamdeck', oemRearMap: 'left' as unknown as Record<string, string> } } });
if ('oemRearMap' in rearNonObject.input.outputTarget) throw new Error('non-object oemRearMap must be deleted');
const rearDefaultEmpty = normalizeSettings({ input: { outputTarget: { persona: 'steamdeck', buttonMappingEnabled: true } } });
if ('oemRearMap' in rearDefaultEmpty.input.outputTarget) throw new Error('absent oemRearMap must stay absent (default empty config = zero behaviour change)');
const rearPartial = normalizeSettings({ input: { outputTarget: { persona: 'steamdeck', oemRearMap: { m1: 'left', m2: 'bad', l4: 'BOTH' } } } });
if (rearPartial.input.outputTarget.oemRearMap?.m1 !== 'left' || rearPartial.input.outputTarget.oemRearMap?.l4 !== 'both' || 'm2' in (rearPartial.input.outputTarget.oemRearMap || {})) throw new Error('oemRearMap must drop invalid entries while keeping valid ones');

// CAS 深合并（mergeSettings, settingsRepository.ts:284-289）：保存只带 outputTarget.oemRearMap，
// 不得覆盖同段落其它字段（persona/buttonMappingEnabled/未知未来字段）。
const rearBase: InputSettingsSnapshot = {
  schemaVersion: 1, revision: 7, appliedRevision: null, appliedConfigHash: null, applyStatus: 'unknown',
  outputTarget: { persona: 'steamdeck', buttonMappingEnabled: true, oemRearMap: { m1: 'left' }, customFutureField: { keep: true } },
  buttonMapping: { rules: {} }, gyroMotion: { enabled: false },
  ownership: { mode: 'ymcc-semantic' }, diagnostics: { inputLoggingEnabled: false },
};
const rearSaved = evaluateInputCas(rearBase, 7, { outputTarget: { oemRearMap: { m1: 'off', m2: 'both', l4: 'left', r4: 'right' } } });
if (!rearSaved.ok || rearSaved.revision !== 8 || rearSaved.value.applyStatus !== 'saved-pending') throw new Error('oemRearMap CAS save must enter saved-pending at revision+1');
if (rearSaved.value.outputTarget.persona !== 'steamdeck' || rearSaved.value.outputTarget.buttonMappingEnabled !== true || !rearSaved.value.outputTarget.customFutureField.keep) throw new Error('oemRearMap CAS patch must preserve sibling outputTarget fields');
if (rearSaved.value.outputTarget.oemRearMap?.m1 !== 'off' || rearSaved.value.outputTarget.oemRearMap?.m2 !== 'both' || rearSaved.value.outputTarget.oemRearMap?.l4 !== 'left' || rearSaved.value.outputTarget.oemRearMap?.r4 !== 'right') throw new Error('oemRearMap CAS patch values were not persisted');
const rearDeep = evaluateInputCas(rearBase, 7, { outputTarget: { oemRearMap: { m1: 'off' } } });
if (rearDeep.value.outputTarget.oemRearMap?.m1 !== 'off' || rearDeep.value.outputTarget.oemRearMap?.m2 !== rearBase.outputTarget.oemRearMap?.m2) throw new Error('oemRearMap CAS patch must deep-merge keys (unpatched keys retained)');
const rearRejected = evaluateInputCas(rearBase, 6, { outputTarget: { oemRearMap: { m1: 'left' } } });
if (rearRejected.ok || rearRejected.value.outputTarget.oemRearMap?.m1 !== 'left') throw new Error('stale oemRearMap CAS write must be rejected without mutation');
console.log('settings CAS selftest: PASS');

// Retired output IDs migrate once without enabling input or retaining old identity receipts.
for (const [previous, current] of [['xbox360', 'elite'], ['dualshock4', 'dualsense-edge'], ['dualsense', 'dualsense-edge']]) {
  for (const enabled of [false, true]) for (const gyro of [false, true]) {
    const source = { startupDesired: { virtualGamepadPersona: previous, gyroPreset: 'fps', extension: 42 }, input: {
      revision: 7, appliedRevision: 7, appliedConfigHash: 'old', pendingConfigHash: 'old',
      hostAcknowledgedRevision: 7, hostAcknowledgedConfigHash: 'old', applyStatus: 'active',
      outputTarget: { persona: previous, buttonMappingEnabled: enabled, gyroEnabled: gyro, descriptorHash: 'old', closure: 'CLOSED', extension: 123 },
      gameOverride: { sessionId: 'session', outputTarget: { persona: previous, buttonMappingEnabled: enabled, gyroEnabled: gyro, descriptorHash: 'old', closure: 'CLOSED' } },
    } };
    const before = JSON.stringify(source), migrated = normalizeSettings(source);
    if (JSON.stringify(source) !== before) throw new Error('persona migration changed the caller-owned document');
    const target = migrated.input.outputTarget;
    if (target.persona !== current || target.buttonMappingEnabled !== enabled || target.gyroEnabled !== gyro || target.descriptorHash !== null || target.closure !== 'UNENCLOSED' || target.extension !== 123) throw new Error('retired base persona migration lost settings or trusted the old identity');
    if (migrated.input.gameOverride !== null) throw new Error('retired game overlay survived normalization');
    if (migrated.startupDesired.virtualGamepadPersona !== current || migrated.startupDesired.extension !== 42) throw new Error('retired startup persona or extension migration failed');
    if (migrated.input.appliedConfigHash !== null || migrated.input.hostAcknowledgedConfigHash !== null || migrated.input.hostAcknowledgedRevision !== null || migrated.input.applyStatus !== 'saved-pending') throw new Error('old identity acknowledgement survived persona migration');
    if (JSON.stringify(normalizeSettings(migrated)) !== JSON.stringify(migrated)) throw new Error('persona migration is not idempotent');
  }
}
console.log('retired controller persona migration: PASS (12 target/overlay/startup/receipt cases)');
if (process.argv.includes('--input-only')) process.exit(0);

// Config storm: defaults describe known scalar types; unknown keys stay opaque.
// Keep the original CAS, bounds, persona migration and write-failure assertions above.
const scalarDefaults = normalizeSettings({});
const scalarPaths: string[][] = [];
function collectScalars(value: Record<string, any>, path: string[] = []): void {
  for (const [key, child] of Object.entries(value)) {
    if (key === 'configurationBaseline') continue; // Future receipts must reject, never repair.
    if (child !== null && typeof child === 'object' && !Array.isArray(child)) collectScalars(child, [...path, key]);
    else if (['string', 'number', 'boolean'].includes(typeof child)) scalarPaths.push([...path, key]);
  }
}
collectScalars(scalarDefaults);
let scalarChecks = 0;
for (const path of scalarPaths) {
  const expected = path.reduce((value: any, key) => value[key], scalarDefaults);
  for (const wrong of [null, [], {}, NaN, Infinity, true, 123, 'wrong-type']) {
    if (typeof wrong === typeof expected && !(typeof wrong === 'number' && !Number.isFinite(wrong))) continue;
    const document: any = structuredClone(scalarDefaults);
    const parent = path.slice(0, -1).reduce((value: any, key) => value[key], document);
    parent[path[path.length - 1]] = wrong;
    document.futureExtension = { nested: [1, 'keep', { flag: true }] };
    const repaired = normalizeSettings(document);
    const actual = path.reduce((value: any, key) => value[key], repaired);
    const field = path.join('.');
    // Malformed saved preferences and provenance have their own recovery rules.
    let repairedValue = expected;
    if (field === 'gamepad.mouseMode') repairedValue = 'off';
    if (field === 'gamepad.mouseBackend') repairedValue = 'joyxoff';
    if (field === 'performanceSchedule.templateDefaults') repairedValue = false;
    if (actual !== repairedValue) throw new Error(`wrong scalar repair: ${field} ${String(wrong)} => ${String(actual)}`);
    if (JSON.stringify(repaired.futureExtension) !== JSON.stringify(document.futureExtension)) throw new Error('storm erased unknown extension');
    scalarChecks++;
  }
}
for (const invalid of [true, false, '', '8', [], {}, NaN, Infinity]) {
  const repaired = normalizeSettings({ input: { appliedRevision: invalid, hostAcknowledgedRevision: invalid } });
  if (repaired.input.appliedRevision !== null || repaired.input.hostAcknowledgedRevision !== null)
    throw new Error('invalid nullable revision fabricated an acknowledgement');
}
const legal = normalizeSettings({ ui: { theme: 'custom', backgroundOpacity: 0.35 }, music: { volume: 0.42 },
  input: { revision: 48, outputTarget: { persona: 'disabled', future: { marker: 37 } } }, extensions: { future: ['keep'] } });
if (JSON.stringify(normalizeSettings(legal)) !== JSON.stringify(legal)) throw new Error('legal config was not stable across normalization');
console.log(`settings scalar storm: PASS (${scalarChecks} wrong-type cases, nullable revisions and legal round trip)`);
