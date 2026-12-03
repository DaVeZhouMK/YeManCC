import type { FanNode, FanPreset } from './fanApi';

/** One factory source for new settings, migration fallback, and Reset. */
export const DEFAULT_FAN_PRESET_CURVES: Record<FanPreset, FanNode[]> = {
  soft: [
    { tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 15 },
    { tempC: 69, dutyPercent: 30 }, { tempC: 100, dutyPercent: 70 },
  ],
  balanced: [
    { tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 30 },
    { tempC: 70, dutyPercent: 65 }, { tempC: 90, dutyPercent: 100 },
  ],
  aggressive: [
    { tempC: 0, dutyPercent: 0 }, { tempC: 40, dutyPercent: 30 },
    { tempC: 65, dutyPercent: 67 }, { tempC: 80, dutyPercent: 100 },
  ],
};
