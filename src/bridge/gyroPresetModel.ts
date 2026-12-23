// Shared original preset expansion; pure data, no IO or hardware owner.
export const GYRO_PRESET_KEYS = ['fps', 'racing', 'custom', 'steam'] as const;
export type GyroPresetKey = typeof GYRO_PRESET_KEYS[number];

export function isGyroPresetKey(value: unknown): value is GyroPresetKey {
  return typeof value === 'string' && (GYRO_PRESET_KEYS as readonly string[]).includes(value);
}

export function isSteamControlledGyro(motion: { activePreset?: unknown; preset?: unknown }): boolean {
  return (isGyroPresetKey(motion.activePreset) ? motion.activePreset : motion.preset) === 'steam';
}

/**
 * 电源联动只需预设定义字段。显式换档另用 gyroPresetDefaults 补齐独立参数。
 */
const GYRO_PRESET_DEFINING_FIELDS: Record<GyroPresetKey, Record<string, unknown>> = {
  fps: { motionMode: 'off', motionTrigger: 'LT', outputStick: 'right', outputAxis: 'xy', motionInput: 'local-space', aimingSightsTrigger: '', gyroWeight: 1.3 },
  racing: { motionMode: 'on', motionTrigger: '', outputStick: 'left', outputAxis: 'x', motionInput: 'joystick-steering' },
  steam: { motionMode: 'off', motionTrigger: null, motionInput: 'local-space' },
  custom: { motionMode: 'on', motionTrigger: '' },
};

/**
 * UI 形态的预设快照（gyroMotion.presets[key]）→ native 消费的持久形态，
 * 口径与 GyroMotionView.saveNow 完全一致：motionMode 'suppress' 落盘为
 * 'on' + 触发键；'on' 必须把触发键写成 null（常开）。
 */
export function gyroMotionParamsForPreset(kind: GyroPresetKey, presets: unknown): Record<string, unknown> {
  const stored = presets && typeof presets === 'object' && !Array.isArray(presets)
    ? (presets as Record<string, unknown>)[kind]
    : null;
  const source: Record<string, unknown> = stored && typeof stored === 'object' && !Array.isArray(stored)
    ? { ...(stored as Record<string, unknown>) }
    : { ...GYRO_PRESET_DEFINING_FIELDS[kind], innerDeadzone: 1, antiDeadzone: 20, autoCalibrate: true };
  const uiMode = typeof source.motionMode === 'string' ? source.motionMode : 'on';
  const trigger = typeof source.motionTrigger === 'string' ? source.motionTrigger.trim() : '';
  const params = presetFields(source);
  params.motionMode = uiMode === 'suppress' ? 'on' : uiMode;
  params.motionTrigger = uiMode === 'on' ? null : (trigger || 'LT');
  if (kind === 'steam') {
    params.motionMode = 'off';
    params.motionTrigger = null;
    params.aimingSightsTrigger = null;
  }
  return params;
}


function presetFields(source: Record<string, unknown>): Record<string, unknown> {
  const params = { ...source };
  // Keep the current device and global switches when opening older preset records.
  for (const key of ['gyroMode', 'provider', 'calibrationId', 'calibration', 'controllerSensorIndex',
    'closure', 'revision', 'schemaVersion', 'unit', 'presets', 'virtualPadLink', 'enabled', 'outputMode', 'preset', 'activePreset'])
    delete params[key];
  return params;
}

export function readSensitivityCurve(value: unknown): Array<[number, number]> | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const nodes: Array<[number, number]> = [];
  for (const pair of value) {
    if (!Array.isArray(pair) || pair.length !== 2 ||
        ![pair[0], pair[1]].every(v => Number.isFinite(v) && v >= 0 && v <= 1)) return null;
    nodes.push([pair[0], pair[1]]);
  }
  nodes.sort((a, b) => a[0] - b[0]);
  return nodes.some(([x], i) => i > 0 && x === nodes[i - 1][0]) ? null : nodes;
}

// Full UI defaults are for explicit bank changes and reset only. A power
// toggle or a single-field edit must not reinitialize the current tuning.
export function gyroPresetDefaults(kind: GyroPresetKey): Record<string, unknown> {
  return {
    motionMode: 'on', motionTrigger: '', outputStick: 'right', outputAxis: 'xy',
    motionInput: 'local-space', steeringAxis: 'roll', gyroMultiplier: 1,
    accelerometerMultiplier: 1, motionSensitivityX: 1.5, motionSensitivityY: 1.5,
    velocityMode: 'default', velocityScale: 1, innerDeadzone: 1, outerDeadzone: 0,
    antiDeadzone: 20, gyroWeight: 1.8, outputShape: 'circle', invertHorizontal: false,
    invertVertical: false, steeringMaxAngle: 30, steeringPower: 1, steeringDeadzone: 0.5,
    aimingSightsMultiplier: 0.3, aimingSightsTrigger: '', autoCalibrate: true,
    motionSensitivityArray: Array.from({ length: 49 }, (_, i) => [i / 48, i / 48]),
    responseCurvePoints: null, ...GYRO_PRESET_DEFINING_FIELDS[kind],
  };
}

export function gyroPresetSwitchPatch(kind: GyroPresetKey, motion: Record<string, unknown>): Record<string, unknown> {
  const record = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const prior = isGyroPresetKey(motion.activePreset) ? motion.activePreset : motion.preset;
  const presets = { ...record(motion.presets) };
  const defaults = gyroPresetDefaults(kind);
  const fields = Object.keys(defaults);
  const tuning = (source: Record<string, unknown>) =>
    Object.fromEntries(fields.filter(key => source[key] !== undefined).map(key => [key, source[key]]));
  if (isGyroPresetKey(prior)) {
    // Legacy top-level tuning may be the only copy. Do not bank device identity or power.
    const legacy = tuning(motion);
    if (motion.motionMode === 'on' && motion.motionTrigger) legacy.motionMode = 'suppress';
    // Match page hydration: an existing bank wins over stale top-level values.
    const previous = presetFields({ ...legacy, ...record(presets[prior]) });
    presets[prior] = prior === 'steam' ? gyroMotionParamsForPreset(prior, { steam: previous }) : previous;
  }
  const target = { ...defaults, ...tuning(record(presets[kind])) };
  target.motionSensitivityArray = readSensitivityCurve(target.motionSensitivityArray) ?? defaults.motionSensitivityArray;
  const params = gyroMotionParamsForPreset(kind, { [kind]: target });
  // Older custom banks store a scalar as well as the modern response curve.
  // Restore only that finite value, never arbitrary legacy device fields.
  const sensitivity = record(presets[kind]).sensitivity;
  if (typeof sensitivity === 'number' && Number.isFinite(sensitivity)) params.sensitivity = sensitivity;
  params.aimingSightsTrigger ||= null;
  // Re-enabling reads the bank, not just the live patch. Save UI trigger
  // semantics there (suppress is encoded as on + key only for native output).
  presets[kind] = presetFields({ ...record(presets[kind]), ...(kind === 'steam' ? params : target) });
  return { ...params, deadzone: params.innerDeadzone, preset: kind, activePreset: kind, presets };
}

/** Expand an explicit power/link action, never page hydration or boot intent.
 * A remembered preset wins. Legacy configured top-level parameters remain usable;
 * the untouched off/empty-trigger baseline gets the selected preset's defaults.
 */
export function gyroMotionForEnable(value: unknown): Record<string, unknown> {
  const motion = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
  const kind = isGyroPresetKey(motion.activePreset) ? motion.activePreset
    : isGyroPresetKey(motion.preset) ? motion.preset : 'fps';
  const presets = motion.presets && typeof motion.presets === 'object' && !Array.isArray(motion.presets)
    ? motion.presets as Record<string, unknown> : {};
  const stored = presets[kind];
  const hasStored = stored && typeof stored === 'object' && !Array.isArray(stored);
  const trigger = typeof motion.motionTrigger === 'string' ? motion.motionTrigger.trim() : '';
  const configured = motion.motionMode === 'on' ||
    (['off', 'toggle'].includes(String(motion.motionMode)) && trigger !== '');
  let params = hasStored || !configured ? gyroMotionParamsForPreset(kind, presets) : {};
  if (kind === 'steam') params = gyroMotionParamsForPreset(kind, { steam: { ...motion, ...params } });
  return { ...motion, ...params, preset: kind, activePreset: kind, enabled: true, outputMode: 'virtual-stick' };
}
