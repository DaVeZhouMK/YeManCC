// Read-only field join. Recompute the ETL SHA while private inputs still exist.
// This qualifies one observation for comparison; it does not accept a CPU win.
import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadMetadata, readExposure, readLogs } from './Read-MouseForegroundExposure.mjs';

const check = (ok, reason) => { if (!ok) throw new Error(reason); };
const sha = value => typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value);
const samePath = (a, b) => typeof a === 'string' && typeof b === 'string' &&
    (process.platform === 'win32' ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));
const nonnegative = n => Number.isFinite(n) && n >= 0;

async function hashTrace(file) {
    const handle = await open(file, 'r');
    try {
        const pre = await handle.stat();
        check(pre.isFile() && pre.size > 0 && pre.size <= 4 * 1024 ** 3, 'invalid-etl-size');
        const digest = createHash('sha256');
        let bytes = 0;
        const stream = handle.createReadStream({end: pre.size - 1, autoClose: false});
        for await (const chunk of stream) { digest.update(chunk); bytes += chunk.length; }
        const post = await handle.stat();
        check(bytes === pre.size && post.size === pre.size && post.mtimeMs === pre.mtimeMs, 'etl-changed-during-read');
        return { bytes, sha256: digest.digest('hex') };
    } finally { await handle.close(); }
}

export async function readAutoMousePeakArm(captureRoot, replayFile, planFile, nativeLogs) {
    const get = (name, max) => loadMetadata(path.join(captureRoot, name), max);
    const [id, window, stop, replay, plan] = await Promise.all([
        get('IDENTITY.json'), get('PEAK-SWEEP-WINDOW.json', 256 * 1024), get('WPR-STOP.json'),
        loadMetadata(replayFile, 4 * 1024 ** 2), loadMetadata(planFile),
    ]);
    const p = replay.report;
    const etl = path.join(captureRoot, 'YMCC-CPU.etl');
    check(id.peakSweep === true && id.profile === 'YmccCpuScheduling.Verbose.File' && sha(id.profileSha256) &&
        id.pid === window.pid && id.birthFileTime === window.birthFileTime && id.diskImageSha256 === window.diskImageSha256 &&
        p?.targetPid === window.pid && samePath(p.rootImage?.path, id.imagePath) &&
        p.beginUtc === window.beginUtc && p.endUtc === window.endUtc, 'replay-writer-or-window-mismatch');
    check(typeof id.instanceName === 'string' && id.instanceName === `YMCC-CPU-${path.basename(path.resolve(captureRoot))}` &&
        stop.onlyOwnInstanceStopped === id.instanceName && stop.traceSaved === true && stop.exitCode === 0 &&
        !stop.failure && !stop.scratchCleanupError && !stop.cancelledForDiskPressure && !stop.cancelledForForegroundMismatch &&
        samePath(stop.path, etl) && samePath(replay.etl, etl) && sha(replay.sha256) && replay.sha256 === stop.sha256 &&
        replay.eventsLost === 0, 'trace-stop-binding-mismatch');
    const complete = p.status === 'COMPLETE_SCHEDULER_INTERVAL';
    check((complete || p.status === 'PARTIAL_INTERVAL_OBSERVED_PEAKS_ONLY') && nonnegative(p.unboundCpuMs) &&
        nonnegative(p.unobservedCpuMs) && complete === (p.unboundCpuMs === 0 && p.unobservedCpuMs === 0), 'scheduler-coverage-mismatch');
    check(p.hostPeakBoundsStatus === 'LOWER_KNOWN_HOST_UPPER_ALL_UNRESOLVED' && Number.isSafeInteger(p.logicalProcessors) &&
        p.logicalProcessors > 0 && Array.isArray(p.hostPeakBounds) && p.hostPeakBounds.length === 4 &&
        p.hostPeakBounds.every((v, i) => v.windowMs === [10, 25, 100, 250][i] && nonnegative(v.lowerScheduledMs) &&
            nonnegative(v.upperScheduledMs) && v.lowerScheduledMs <= v.upperScheduledMs &&
            v.upperScheduledMs <= v.windowMs * p.logicalProcessors && (!complete || v.lowerScheduledMs === v.upperScheduledMs)),
    'host-peak-bounds-invalid');
    const exposure = await readExposure(window, plan, readLogs(nativeLogs), { requireTrajectory: true });
    const trace = await hashTrace(etl);
    check(trace.sha256 === replay.sha256, 'etl-sha-mismatch');
    return {status: 'AUTO_MOUSE_ARM_BOUND', schedulerCoverage: p.status, trace,
        profileSha256: id.profileSha256, beginUtc: window.beginUtc, endUtc: window.endUtc,
        scene: {game: plan.game, desktop: plan.desktop, backend: plan.backend}, exposure,
        unboundCpuMs: p.unboundCpuMs, unobservedCpuMs: p.unobservedCpuMs, hostPeakBounds: p.hostPeakBounds,
        wholeTreePeakAcceptance: false, cpuAcceptance: false};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        const [capture, replay, plan, ...logs] = process.argv.slice(2);
        console.log(JSON.stringify(await readAutoMousePeakArm(capture, replay, plan, logs)));
    } catch (error) { console.error(JSON.stringify({status: 'AUTO_MOUSE_ARM_REJECTED', error: error.message})); process.exitCode = 1; }
}
