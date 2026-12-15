import assert from 'node:assert/strict';

// Independent reference selections. Checking counts alone misses swapped fields.
const minimal = ['fps', 'cpuPower', 'cpuTemp'];
const common = [
  ...minimal, 'fps1', 'frametimeGraph', 'tdpLimit', 'cpuClock', 'cpuCores',
  'gpuUsage', 'gpuBar', 'gpuPower', 'gpuClock', 'vramUsageBar', 'ramUsageBar',
  'batteryPercent', 'batteryBar', 'batteryPower', 'batteryTime',
];
const standard = [...common, 'cpuUsage', 'cpuVoltage', 'gpuTemp', 'vramUsed', 'ramUsed'];
const detailed = [
  ...standard, 'fpsLimit', 'frametime', 'cpuUsageBar', 'fanSpeed', 'fanSpeedBar',
  'gpuVoltage', 'vramTotal', 'vramAvailable', 'vramUsage', 'ramTotal', 'ramAvailable',
  'ramUsage', 'netDown', 'netUp', 'diskRead', 'diskWrite',
];
const presets = {minimal, simple: [...common, 'vramUsage', 'ramUsage'], standard, detailed};
const metricIds = [...detailed, 'clock'].sort();

export function assertHudPresets(model) {
  assert.deepEqual(model.HUD_DATA_PRESETS.map(p => p.value), Object.keys(presets), 'HUD preset order');
  assert.deepEqual(model.HUD_METRICS.map(m => m.id).sort(), metricIds, 'HUD metric catalog');
  for (const [id, selected] of Object.entries(presets)) {
    const fields = model.hudDataPresetFields(id);
    const expected = Object.fromEntries(metricIds.map(key => [key, selected.includes(key)]));
    assert.deepEqual(fields, expected, id + ' HUD switches');
    assert.equal(model.detectHudDataPreset(fields), id, id + ' HUD preset round-trip');
  }
}
