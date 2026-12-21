// Display transport projection only. Saved preferences and the shared unified
// snapshot retain their images; each output frame carries its active raster.
import { hudLayoutFields } from './monitorHudModel';
import type { HudData, HudDisplayPreferences, MonitorOutputPreferences } from './monitorHudModel';
export function hudWirePreferences(preferences: MonitorOutputPreferences): MonitorOutputPreferences {
  const {ymccTemplates: _banks, ymccTemplateResets: _resets, ...wire}=preferences;
  if (wire.ymcc.alternateStyle || wire.ymcc.thirdStyle) {
    const {alternateStyle: _inactive, thirdStyle: _third, ...active}=wire.ymcc;
    wire.ymcc=active;
  }
  if (wire.ymcc.layout==='rtssClassic'||wire.ymcc.layout==='steamOs') return {...wire,ymcc:{...wire.ymcc,fields:hudLayoutFields(wire.ymcc),underlayImage:''}};
  if (preferences.ymcc.underlay === 'custom' || !preferences.ymcc.underlayImage) return wire;
  return { ...wire, ymcc: { ...wire.ymcc, underlayImage: '' } };
}
export function hudDisplayWirePreferences(preferences: MonitorOutputPreferences): HudDisplayPreferences {
  const wire = hudWirePreferences(preferences);
  // Both displays only consult preset banks when flat fields are absent.
  const fields = wire.ymcc.fields;
  if (!fields || typeof fields !== 'object' || Array.isArray(fields) ||
      !Object.values(fields).some(value => typeof value === 'boolean')) return wire;
  const { dataPresetFields: _presets, ...appearance } = wire.ymcc;
  return { ...wire, ymcc: appearance };
}
export function hudWireData(data: HudData, preferences: MonitorOutputPreferences): HudData {
  if (!data.gameLogo || (preferences.ymcc.layout!=='rtssClassic' && preferences.ymcc.layout!=='steamOs' && preferences.ymcc.underlay === 'game-logo')) return data;
  return { ...data, gameLogo: '' };
}
