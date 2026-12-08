// Offline only: compare compact receipts before deciding whether a field run
// supports a host-peak improvement. No deployment, ETL reads, or file writes.
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadMetadata } from './Read-MouseForegroundExposure.mjs';

const demand = (ok, reason) => { if (!ok) throw new Error(reason); };
const hex = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const uint = value => Number.isSafeInteger(value) && value > 0;
const nonnegative = n => Number.isFinite(n) && n >= 0;
const decimal = value => typeof value === 'string' && /^[1-9][0-9]{0,18}$/.test(value);
const widths = [10, 25, 100, 250];
const order = 'AAABBA'; // A/A control, A/B, then B/A.
const fields = ['firstOffsetMs', 'lastOffsetMs'];
const driftLimitMs = 250; // fixed before the first measurement

export function compareAutoMousePeaks(receipts, seals) {
    demand(Array.isArray(receipts) && receipts.length === order.length &&
        hex(seals?.A) && hex(seals?.B) && seals.A !== seals.B, 'invalid-campaign-or-seals');
    const base = receipts[0];
    const identity = s => [s?.pid, s?.birth, s?.hwnd];
    const sameIdentity = (a,b) => identity(a).every((v,i) => v === identity(b)[i]);
    const baseRuns = base?.exposure?.trajectory?.runs;
    demand(Array.isArray(baseRuns) && baseRuns.length >= 5 && baseRuns.length % 2 === 1, 'invalid-workload-shape');
    const pids = new Set(), traces = new Set();
    let previousEnd = 0;
    for (const [i,r] of receipts.entries()) {
        const {exposure:e, scene:s} = r;
        const coverage = r.schedulerCoverage;
        const complete = coverage === 'COMPLETE_SCHEDULER_INTERVAL';
        demand((complete || coverage === 'PARTIAL_INTERVAL_OBSERVED_PEAKS_ONLY') && nonnegative(r.unboundCpuMs) &&
            nonnegative(r.unobservedCpuMs) && complete === (r.unboundCpuMs === 0 && r.unobservedCpuMs === 0), 'invalid-scheduler-coverage');
        demand(r.status === 'AUTO_MOUSE_ARM_BOUND' && e?.status === 'AUTO_CLASSIFICATION_RECEIPTS_MATCHED' &&
            e.trajectory?.status === 'SAMPLED_ALTERNATING_FOREGROUND' && e.exeSha256 === seals[order[i]] &&
            uint(e.writerPid) && decimal(e.writerBirth) && hex(r.trace?.sha256) && uint(r.trace.bytes) &&
            hex(r.profileSha256) && r.profileSha256 === base.profileSha256, 'unbound-arm-or-profile');
        const instance = `${e.writerPid}:${e.writerBirth}`;
        demand(!pids.has(instance) && !traces.has(r.trace.sha256), 'reused-trace-or-process-instance');
        pids.add(instance); traces.add(r.trace.sha256);
        const begin = Date.parse(r.beginUtc), end = Date.parse(r.endUtc), duration = end - begin;
        demand(begin >= previousEnd && duration >= 1000 && duration <= 60000 &&
            Math.abs(duration - (Date.parse(base.endUtc) - Date.parse(base.beginUtc))) <= driftLimitMs, 'overlapping-or-mismatched-windows');
        previousEnd = end;
        demand(['ymcc','joyxoff'].includes(s?.backend) && s.backend === base.scene.backend &&
            [s.game,s.desktop].every(x=>uint(x?.pid) && decimal(x.birth) && decimal(x.hwnd)) &&
            s.game.pid !== s.desktop.pid && s.game.hwnd !== s.desktop.hwnd &&
            sameIdentity(s.game, base.scene.game) && sameIdentity(s.desktop, base.scene.desktop), 'scene-identity-changed');
        demand(JSON.stringify(e.trajectory.controlledOffsetsMs ?? null) ===
            JSON.stringify(base.exposure.trajectory.controlledOffsetsMs ?? null), 'focus-control-schedule-changed');
        const runs = e.trajectory.runs;
        demand(Array.isArray(runs) && runs.length === baseRuns.length && Array.isArray(e.sequence) && e.sequence.length === runs.length &&
            runs.every((run,j) => run.role === (j % 2 ? 'desktop' : 'game') && run.role === e.sequence[j].role &&
                fields.every(f => nonnegative(run[f]) && run[f] <= duration) && run.lastOffsetMs - run.firstOffsetMs >= 500 &&
                (!j || run.firstOffsetMs > runs[j-1].lastOffsetMs)), 'invalid-alternating-workload');
        demand(runs.every((run,j) => fields.every(f => Math.abs(run[f]-baseRuns[j][f]) <= driftLimitMs)), 'scene-transition-timing-drift');
        demand(Array.isArray(r.hostPeakBounds) && r.hostPeakBounds.length === widths.length &&
            r.hostPeakBounds.every((b,j) => b.windowMs === widths[j] && nonnegative(b.lowerScheduledMs) &&
                nonnegative(b.upperScheduledMs) && b.lowerScheduledMs <= b.upperScheduledMs && (!complete || b.lowerScheduledMs === b.upperScheduledMs)),
            'invalid-host-bounds');
    }
    const comparable = widths.map((windowMs,i) => {
        const delta = (reference, comparison) => {
            const a = receipts[reference].hostPeakBounds[i], b = receipts[comparison].hostPeakBounds[i];
            return {lowerMs: b.lowerScheduledMs - a.upperScheduledMs, upperMs: b.upperScheduledMs - a.lowerScheduledMs};
        };
        const control = delta(0,1), ab = delta(2,3), ba = delta(5,4);
        const controlEnvelopeMs = Math.max(Math.abs(control.lowerMs),Math.abs(control.upperMs));
        return {windowMs, control, ab, ba, controlEnvelopeMs,
            bothPairsBelowControl: ab.upperMs < -controlEnvelopeMs && ba.upperMs < -controlEnvelopeMs};
    });
    return {status:'HOST_PEAK_BOUNDS_COMPARED', scope:'held YMCC host only', order, scene:base.scene, images:seals,
        traceSha256:receipts.map(r=>r.trace.sha256), timingToleranceMs:driftLimitMs, widths:comparable,
        cpuAcceptance:false, wholeTreePeakAcceptance:false};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        const [sealFile, ...files] = process.argv.slice(2);
        demand(files.length === 6, 'expected-six-chronological-arm-receipts');
        console.log(JSON.stringify(compareAutoMousePeaks(await Promise.all(files.map(file => loadMetadata(file))), await loadMetadata(sealFile))));
    } catch (error) { console.error(JSON.stringify({status:'AUTO_MOUSE_CAMPAIGN_REJECTED', error:error.message})); process.exitCode=1; }
}
