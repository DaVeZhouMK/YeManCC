import type { BootConfig } from './bootModeModel';
import { normalizeContinuousControls, normalizeControlPowerSchemes } from './performanceControls';
import { continuousControlsFromSchedule, snapshotPerformanceSchedule, type PerformanceScheduleConfig, type ScheduleMode } from './performanceSchedule';

const tierNames: readonly ScheduleMode[] = ['eco','balanced','medium','performance','elite','extreme'];
export function selectedLegacyBootTier(value: BootConfig, side: 'ac' | 'dc'): ScheduleMode | undefined {
    const raw = value.schedule as unknown as PerformanceScheduleConfig | undefined;
    const profiles = raw?.profiles?.[side];
    if (!raw || raw.controls || !profiles || (raw.configured !== true && raw.configured !== undefined)) return;
    let selected = raw.active?.[side];
    // Only a single-tier legacy record with no ownership or selection metadata
    // is unambiguous. Never turn a dormant entry into a fallback selection.
    if (raw.configured === undefined && raw.active === undefined) {
        const recorded = tierNames.filter(name => Object.prototype.hasOwnProperty.call(profiles, name));
        if (recorded.length === 1) selected = recorded[0];
    }
    if (tierNames.includes(selected) && typeof profiles[selected]?.tdpMax === 'number') return selected;
}

// Convert a named-tier layer before another layer can hide it with controls.
// The schedule reader supplies defaults for absent sides; those are not overrides.
export function legacyBootTierControls(value: BootConfig) {
    const raw = value.schedule as unknown as PerformanceScheduleConfig | undefined;
    if (!raw?.profiles || raw.controls) return;
    const ac = selectedLegacyBootTier(value, 'ac'), dc = selectedLegacyBootTier(value, 'dc');
    if (!ac && !dc) return;
    const schedule = snapshotPerformanceSchedule({ ...raw, configured: true,
        active: { ...raw.active, ...(ac ? { ac } : {}), ...(dc ? { dc } : {}) } });
    const controls: Record<string, unknown> = {};
    const banks = continuousControlsFromSchedule(schedule);
    if (ac) controls.ac = banks.ac;
    if (dc) controls.dc = banks.dc;
    return controls;
}

/** Version 2 created a pair of Yeman defaults even for an unused tier bank. */
export function bootPowerSchemeIntent(value: BootConfig) {
    if (value.powerSchemes != null) return value.powerSchemes;
    const schedule = value.schedule as unknown as PerformanceScheduleConfig | undefined;
    const pair = schedule?.powerSchemes;
    if (schedule?.version === 2 && schedule.profiles && !schedule.controls &&
        pair?.ac === 'yeman' && pair.dc === 'yeman' &&
        !selectedLegacyBootTier(value, 'ac') && !selectedLegacyBootTier(value, 'dc')) return;
    return pair;
}

/** Older presets kept their controls and schemes inside the schedule. */
export function bootPerformanceBanks(value: BootConfig) {
    const schedule = value.schedule as unknown as PerformanceScheduleConfig | undefined;
    return {
        powerSchemes: normalizeControlPowerSchemes(bootPowerSchemeIntent(value)),
        controls: normalizeContinuousControls(value.controls ??
            (schedule ? continuousControlsFromSchedule(snapshotPerformanceSchedule(schedule)) : undefined)),
    };
}
