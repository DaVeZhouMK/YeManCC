import type { DisplayMode } from './api';

// Capture and apply must use the same evidence. Older hosts omit known;
// an explicit denial or ambiguous identifier never authorizes a switch.
export function bootDisplayModes(reply: { known?: boolean; current: string; modes: DisplayMode[] }) {
    const modes: DisplayMode[] = [];
    const seen = new Set<string>();
    if ((reply.known === undefined || reply.known === true) && Array.isArray(reply.modes)) {
        for (const mode of reply.modes) {
            if (typeof mode?.id !== 'string' || !mode.id.trim()) continue;
            if (seen.has(mode.id)) return { modes: [], active: undefined };
            seen.add(mode.id);
            if (Number.isSafeInteger(mode.width) && mode.width > 0 &&
                Number.isSafeInteger(mode.height) && mode.height > 0 &&
                Number.isSafeInteger(mode.refresh) && mode.refresh > 1 &&
                Number.isInteger(mode.orientation) && mode.orientation >= 0 && mode.orientation <= 3)
                modes.push(mode);
        }
    }
    return { modes, active: modes.find(mode => mode.id === reply.current) };
}
