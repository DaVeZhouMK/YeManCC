// Validate independent QPC samples from the passive alternating-focus capture.
const demand = (ok, key) => { if (!ok) throw new Error(key); };
const uint = value => Number.isSafeInteger(value) && value > 0;
const decimal = value => typeof value === 'string' && /^[1-9][0-9]{0,18}$/.test(value);

export function qualifyForegroundTrajectory(window, plan) {
    const trajectory = window.foregroundTrajectory;
    demand(trajectory?.version === 1 && uint(window.qpcFrequency) && uint(window.beginQpc) &&
        uint(window.endQpc) && window.endQpc > window.beginQpc, 'missing-foreground-trajectory-clock');
    demand(Math.abs(1000 * (window.endQpc - window.beginQpc) / window.qpcFrequency -
        (Date.parse(window.endUtc) - Date.parse(window.beginUtc))) <= 50, 'foreground-clock-span-mismatch');
    const { samples } = trajectory;
    demand(Array.isArray(samples) && samples.length >= 15 && samples.length <= 2500, 'invalid-foreground-sample-count');
    const ms = ticks => 1000 * ticks / window.qpcFrequency;
    const runs = [];
    let last = window.beginQpc;
    for (const sample of samples) {
        demand(uint(sample.qpc) && sample.qpc > last && sample.qpc <= window.endQpc &&
            ms(sample.qpc - last) <= 350, 'foreground-sample-gap-or-order');
        demand(sample.gameAlive === true && sample.desktopAlive === true, 'foreground-process-exited');
        const role = ['game', 'desktop'].find(role => {
            const target = plan[role];
            return sample.pid === target.pid && sample.hwnd === target.hwnd &&
                decimal(trajectory[`${role}Birth`]) && trajectory[`${role}Birth`] === target.birth;
        });
        demand(role, 'unexpected-physical-foreground');
        if (runs.at(-1)?.role !== role) runs.push({ role, previousQpc: last, startQpc: sample.qpc, endQpc: sample.qpc });
        else runs.at(-1).endQpc = sample.qpc;
        last = sample.qpc;
    }
    demand(ms(window.endQpc - last) <= 350, 'foreground-final-sample-gap');
    demand(runs.length === plan.sequence.length && runs.every((r, i) => r.role === plan.sequence[i]),
        'physical-foreground-sequence-mismatch');
    demand(runs.every(r => ms(r.endQpc - r.startQpc) >= 500), 'foreground-dwell-too-short');
    if (plan.focusOffsetsMs !== undefined || trajectory.controlledSchedule?.length) {
        const schedule = trajectory.controlledSchedule;
        const offsets = plan.focusOffsetsMs;
        const duration = ms(window.endQpc - window.beginQpc);
        demand(Array.isArray(schedule) && Array.isArray(offsets) && schedule.length === runs.length && offsets.length === runs.length &&
            schedule.every((step,i) => step.role === runs[i].role && step.offsetMs === offsets[i] &&
                Number.isSafeInteger(step.offsetMs) && (i ? step.offsetMs - offsets[i-1] >= 1000 : step.offsetMs === 0) &&
                step.offsetMs <= duration - 990 && ms(runs[i].startQpc - window.beginQpc) >= step.offsetMs - 3 &&
                ms(runs[i].startQpc - window.beginQpc) <= step.offsetMs + 315), 'controlled-focus-schedule-mismatch');
    }
    return { status: 'SAMPLED_ALTERNATING_FOREGROUND', samples: samples.length,
        controlledOffsetsMs: plan.focusOffsetsMs ?? null,
        runs: runs.map(r => ({ role: r.role, earliestOffsetMs: ms(r.previousQpc - window.beginQpc), firstOffsetMs: ms(r.startQpc - window.beginQpc),
            lastOffsetMs: ms(r.endQpc - window.beginQpc) })) };
}
