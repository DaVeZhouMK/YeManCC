export const HUD_VISIBILITIES = [
  { value: 'always', label: '常驻显示' },
  { value: 'game-running', label: '游戏开启显示' },
  { value: 'game-focused', label: '游戏对焦显示' },
] as const;
export type HudVisibility = typeof HUD_VISIBILITIES[number]['value'];

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

// Older saves may mirror only timing, language and/or the drag lock. Keep these
// explicit controls without treating them as a replacement appearance.
export function restoredHudMirror(raw: unknown): Record<string, unknown> | undefined {
  const prefs = record(raw), mirror = record(prefs.ymcc);
  if (mirror.visibility === undefined && mirror.language === undefined && typeof mirror.dragLocked !== 'boolean') return;
  if (Object.keys(mirror).some(key => key !== 'visibility' && key !== 'language' && key !== 'dragLocked')) return;
  const bank = record(prefs.ymccTemplates)[prefs.ymccTemplate === 'A' ? 'A' : 'B'];
  if (bank && typeof bank === 'object' && !Array.isArray(bank))
    return { ...bank, ...(mirror.visibility === undefined ? {} : { visibility: mirror.visibility }),
      ...(typeof mirror.language === 'string' ? { language: mirror.language } : {}),
      ...(typeof mirror.dragLocked === 'boolean' ? { dragLocked: mirror.dragLocked } : {}) };
}

function explicitHudTiming(raw: unknown): HudVisibility | undefined {
  const prefs = record(raw);
  const appearance = record(prefs.ymcc);
  return HUD_VISIBILITIES.find(item => item.value === prefs.ymccVisibility)?.value
    ?? HUD_VISIBILITIES.find(item => item.value === appearance.visibility)?.value;
}

export function readMonitorHudVisibility(raw: unknown): HudVisibility | undefined {
  const timing = explicitHudTiming(raw);
  if (timing) return timing;
  const prefs = record(raw), banks = record(prefs.ymccTemplates);
  const selected = record(banks[prefs.ymccTemplate === 'A' ? 'A' : 'B']);
  // A partial mirror can lose its legacy timing. Never infer it from one dormant bank.
  if (prefs.ymcc != null && record(banks.A).visibility !== record(banks.B).visibility) return;
  return HUD_VISIBILITIES.find(item => item.value === selected.visibility)?.value;
}

export function withMonitorVisibilityFallback(raw: unknown, global: unknown): unknown {
  if (explicitHudTiming(raw) !== undefined) return raw;
  const timing = readMonitorHudVisibility(global);
  return timing ? { ...record(raw), ymccVisibility: timing } : raw;
}

// Old builds copied the selected bank's default back into the flat mirror.
// Recover only a single change from an all-always snapshot, corroborated by
// both stored owners. A dormant bank by itself is not evidence of user intent.
export function legacySwitchedHudTiming(raw: unknown, stored: unknown): HudVisibility | undefined {
  const live = record(raw), modes = record(stored);
  if (modes.schema !== 1 || live.ymccVisibility !== undefined ||
      (modes.unresolvedGlobal !== undefined && (!Array.isArray(modes.unresolvedGlobal) || modes.unresolvedGlobal.includes('monitor')))) return;
  const preferences = (snapshot: unknown) => record(record(record(snapshot).monitor).preferences);
  const global = preferences(modes.global), prior = preferences(modes.activeSnapshot);
  const from = prior.ymccTemplate, to = live.ymccTemplate;
  if ((from !== 'A' && from !== 'B') || (to !== 'A' && to !== 'B') || from === to ||
      global.ymccTemplate !== to || global.ymccTemplateRevision !== live.ymccTemplateRevision ||
      !Number.isSafeInteger(prior.ymccTemplateRevision) || !Number.isSafeInteger(live.ymccTemplateRevision) ||
      Number(prior.ymccTemplateRevision) < 1 || Number(live.ymccTemplateRevision) <= Number(prior.ymccTemplateRevision)) return;
  const bank = (prefs: Record<string, unknown>, id: string) => record(record(prefs.ymccTemplates)[id]).visibility;
  const timing = bank(live, from);
  if ((timing !== 'game-running' && timing !== 'game-focused') ||
      prior.ymccVisibility !== undefined || bank(prior, from) !== 'always' ||
      record(prior.ymcc).visibility !== 'always' || record(live.ymcc).visibility !== 'always' ||
      bank(prior, to) !== 'always' || bank(live, to) !== 'always') return;
  const flat = record(global.ymcc).visibility;
  // A preset save can retire the global bank fields before the live HUD is rewritten.
  if (global.ymccVisibility === timing && flat === timing) return timing;
  if (bank(global, from) !== timing || bank(global, to) !== 'always' || flat !== 'always' ||
      (global.ymccVisibility !== undefined && global.ymccVisibility !== timing)) return;
  return timing;
}

export function withSharedHudTiming(raw: unknown, timing: HudVisibility) {
  const prefs = record(raw);
  return { ...prefs, ymccVisibility: timing, ymcc: { ...record(prefs.ymcc), visibility: timing } };
}

/** Read from the same settings snapshot. Never fill a missing appearance from a scene. */
export function effectiveMonitorOutput(settings: { rtss: Record<string, unknown>; extensions?: Record<string, unknown> }): unknown {
  const raw = settings.rtss.monitorOutput;
  const modes = record(settings.extensions?.bootModes);
  if (modes.schema !== 1) return raw;
  const recovered = legacySwitchedHudTiming(raw, modes);
  if (recovered) return withSharedHudTiming(raw, recovered);
  return withMonitorVisibilityFallback(raw, record(record(modes.global).monitor).preferences);
}
