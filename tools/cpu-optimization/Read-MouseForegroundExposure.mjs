// Offline receipt reader only. No IPC, process control, recording, or file writes.
import { open } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { qualifyForegroundTrajectory } from './ForegroundTrajectory.mjs';

const positive = v => Number.isSafeInteger(v) && v > 0;
const decimal = v => typeof v === 'string' && /^[1-9][0-9]{0,18}$/.test(v);
const sha = v => typeof v === 'string' && /^[0-9a-f]{64}$/i.test(v);
const utc = v => typeof v === 'string' && /Z$/i.test(v) ? Date.parse(v) : NaN;
const require = (ok, error) => { if (!ok) throw new Error(error); };

// The caller supplies the independently qualified sweep window and exact sealed
// arm identity. This does not qualify ETL coverage or the physical workload.
export async function readExposure(window, plan, rows, { requireTrajectory = false } = {}) {
    const begin = utc(window.beginUtc), end = utc(window.endUtc);
    require(end-begin >= 1000 && end-begin <= 60000, 'invalid-sweep-utc-range');
    require(window.formatVersion === 1 && window.profileMode === 'Scheduling' && window.heldAlive === true &&
        positive(window.pid) && decimal(window.birthFileTime) && sha(window.diskImageSha256) &&
        window.diskImageSha256.toLowerCase() === String(plan.exeSha256).toLowerCase(), 'unbound-scheduling-writer');
    require(['ymcc','joyxoff'].includes(plan.backend), 'invalid-expected-backend');
    const inputs = [plan.game,plan.desktop];
    require(inputs.every(x => x && positive(x.pid) && x.pid !== window.pid && decimal(x.birth) && decimal(x.hwnd)) &&
        plan.game.pid !== plan.desktop.pid && plan.game.hwnd !== plan.desktop.hwnd, 'invalid-foreground-identities');
    require(Array.isArray(plan.sequence) && plan.sequence.length >= 5 && plan.sequence.length <= 21 &&
        plan.sequence.every((item,i) => item === (i%2===0 ? 'game':'desktop')) &&
        plan.sequence.at(-1) === 'game', 'expected-alternating-sequence');
    const result = { writerPid: window.pid, writerBirth: window.birthFileTime, exeSha256: window.diskImageSha256,
        sequence: [], observed: 0, foreignRows: 0, outsideRows: 0, unclassified: 0, cached: 0, cpuAcceptance: false };
    if (requireTrajectory || window.foregroundTrajectory) result.trajectory = qualifyForegroundTrajectory(window, plan);
    let lastSequence = 0, lastTime = 0, power, rulesEpoch;
    for await (const row of rows) {
        if (row.event !== 'mouse-mode-context') continue;
        if (row.pid !== window.pid || row.writerProcessCreation100ns !== window.birthFileTime) { ++result.foreignRows; continue; }
        require(positive(row.observedAt), 'native-publication-clock-missing');
        // Native observedAt is integral UTC milliseconds, not the local log
        // wall clock or the foreground-hook callback timestamp.
        if (row.observedAt <= begin+1 || row.observedAt >= end-1) { ++result.outsideRows; continue; }
        require(positive(row.sequence) && row.sequence>lastSequence && row.observedAt>=lastTime, 'native-publication-order');
        lastSequence=row.sequence; lastTime=row.observedAt; ++result.observed;
        require(row.mode === 'auto' && row.backend === plan.backend && row.pending === false, 'auto-backend-not-observed');
        require(row.powerLifecycle === 'ready' && positive(row.powerGeneration) &&
            (power === undefined || power === row.powerGeneration), 'power-boundary-in-window');
        power=row.powerGeneration;
        require(row.policyReason !== 'steamdeck_managed' && row.provider !== 'steam', 'auto-mouse-owned-by-steam');
        if (row.cachedWindowSample === true) { ++result.cached; continue; }
        if (!row.foregroundCategory || !decimal(row.foregroundCreated)) { ++result.unclassified; continue; }
        const index = inputs.findIndex(x => x.pid===row.foregroundPid && x.birth===row.foregroundCreated && x.hwnd===row.foregroundWindow);
        require(index >= 0, 'unplanned-classified-foreground');
        require(positive(row.classificationRulesEpoch) &&
            (rulesEpoch === undefined || rulesEpoch === row.classificationRulesEpoch), 'game-rules-unqualified-or-changed');
        rulesEpoch=row.classificationRulesEpoch;
        const role = index === 0 ? 'game' : 'desktop';
        require(index === 0 ? row.foregroundCategory==='game' && row.gameTargetPid===plan.game.pid &&
            row.gameObservation==='complete' && row.requestedOn===false && row.policyReason==='game_foreground' :
            row.foregroundCategory==='ordinary', 'wrong-foreground-classification');
        const current = result.sequence.at(-1);
        if (current?.role === role) { current.lastSequence=row.sequence; ++current.publications; }
        else {
            require(plan.sequence[result.sequence.length] === role, 'unexpected-classification-sequence');
            result.sequence.push({role, firstSequence:row.sequence, lastSequence:row.sequence, firstOffsetMs:row.observedAt-begin, publications:1});
        }
    }
    require(result.sequence.length===plan.sequence.length, 'missing-classification-transitions');
    if (result.trajectory) {
        require(result.trajectory.runs.every((run, i) => {
            const at = result.sequence[i].firstOffsetMs;
            // Allow the bounded UTC/QPC span check and integral log clock.
            return at >= run.earliestOffsetMs - 55 && at <= run.lastOffsetMs + 55;
        }), 'classification-outside-physical-foreground');
    }
    return {status:'AUTO_CLASSIFICATION_RECEIPTS_MATCHED', ...result};
}

export async function* readLogs(files) {
    require(files.length>0 && files.length<=4 && new Set(files.map(f=>path.resolve(f).toLowerCase())).size===files.length, 'expected-distinct-log-rotations');
    for (const file of files) {
        const handle = await open(file,'r');
        try {
            const info = await handle.stat();
            require(info.isFile() && info.size <= 32*1024*1024, 'native-log-input-over-limit');
            if (!info.size) continue;
            // Hold the opened file through rotation; bound reads to its size
            // at entry. A torn matching line is an error, not a missing row.
            const stream = handle.createReadStream({encoding:'utf8', end:info.size-1});
            const reader = createInterface({input:stream, crlfDelay:Infinity});
            try {for await (const line of reader) {
                if (!line.includes('mouse-mode-context')) continue;
                yield JSON.parse(line);
            }} finally {reader.close();stream.destroy();}
        } finally {await handle.close();}
    }
}

export async function loadMetadata(file, limit = 65536) {
    const handle = await open(file, 'r');
    try {
        const info = await handle.stat();
        require(info.isFile() && info.size <= limit, 'metadata-over-limit');
        const bytes = Buffer.alloc(info.size + 1);
        let length = 0;
        while (length < bytes.length) {
            const {bytesRead} = await handle.read(bytes, length, bytes.length - length, length);
            if (bytesRead === 0) break;
            length += bytesRead;
        }
        require(length === info.size, 'metadata-changed-during-read');
        return JSON.parse(bytes.subarray(0, info.size).toString('utf8'));
    } finally { await handle.close(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        const args = process.argv.slice(2);
        const requireTrajectory = args[0] === '--require-trajectory';
        if (requireTrajectory) args.shift();
        const [window,plan,...logs]=args;
        console.log(JSON.stringify(await readExposure(await loadMetadata(window, 256 * 1024),await loadMetadata(plan),readLogs(logs),{requireTrajectory})));
    } catch (error) {console.error(JSON.stringify({status:'AUTO_CLASSIFICATION_NOT_QUALIFIED',error:error.message,cpuAcceptance:false}));process.exitCode=1;}
}
