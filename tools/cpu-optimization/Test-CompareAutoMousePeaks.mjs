import assert from 'node:assert/strict';
import { compareAutoMousePeaks } from './Compare-AutoMousePeaks.mjs';

const seals = { A:'a'.repeat(64), B:'b'.repeat(64) };
const origin = Date.parse('2026-12-08T00:00:00Z');
const input = [10,11,10,6,7,12].map((peak,i)=>{
    const roles=['game','desktop','game','desktop','game'];
    return {status:'AUTO_MOUSE_ARM_BOUND', schedulerCoverage:'COMPLETE_SCHEDULER_INTERVAL',
        beginUtc:new Date(origin+i*21000).toISOString(),endUtc:new Date(origin+i*21000+20000).toISOString(),
        profileSha256:'c'.repeat(64), trace:{sha256:String(i).repeat(64),bytes:100}, unboundCpuMs:0,unobservedCpuMs:0,
        scene:{game:{pid:1,birth:'1234567891',hwnd:'12'},desktop:{pid:2,birth:'1234567892',hwnd:'13'},backend:'ymcc'},
        exposure:{status:'AUTO_CLASSIFICATION_RECEIPTS_MATCHED',exeSha256:seals['AAABBA'[i]],writerPid:100+i,writerBirth:'134410588888888888',
            sequence:roles.map(role=>({role})),trajectory:{status:'SAMPLED_ALTERNATING_FOREGROUND',
                runs:roles.map((role,j)=>({role,firstOffsetMs:j*4000+100,lastOffsetMs:j*4000+3900}))}},
        hostPeakBounds:[10,25,100,250].map(windowMs=>({windowMs,lowerScheduledMs:peak,upperScheduledMs:peak}))};
});
const compared=compareAutoMousePeaks(input,seals);
assert.equal(compared.cpuAcceptance,false);
assert.equal(compared.wholeTreePeakAcceptance,false);
assert.deepEqual(compared.widths[0],{windowMs:10,control:{lowerMs:1,upperMs:1},ab:{lowerMs:-4,upperMs:-4},
    ba:{lowerMs:-5,upperMs:-5},controlEnvelopeMs:1,bothPairsBelowControl:true});
const partial=structuredClone(input);
partial[3].schedulerCoverage='PARTIAL_INTERVAL_OBSERVED_PEAKS_ONLY';partial[3].unboundCpuMs=5;
partial[3].hostPeakBounds[2].upperScheduledMs=11;
const ambiguous=compareAutoMousePeaks(partial,seals);
assert.equal(ambiguous.widths[2].bothPairsBelowControl,false);
assert.deepEqual(ambiguous.widths[2].ab,{lowerMs:-4,upperMs:1});
assert.equal(ambiguous.widths[0].bothPairsBelowControl,true);
const noise=structuredClone(input);
noise[1].hostPeakBounds[0].lowerScheduledMs=14;noise[1].hostPeakBounds[0].upperScheduledMs=14;
assert.equal(compareAutoMousePeaks(noise,seals).widths[0].bothPairsBelowControl,false);
const rejects = [
    [r=>r[4].exposure.exeSha256=seals.A,'unbound-arm-or-profile'],
    [r=>r[3].profileSha256='d'.repeat(64),'unbound-arm-or-profile'],
    [r=>r[5].trace.sha256=r[0].trace.sha256,'reused-trace-or-process-instance'],
    [r=>r[5].exposure.writerPid=r[0].exposure.writerPid,'reused-trace-or-process-instance'],
    [r=>r[1].beginUtc=r[0].beginUtc,'overlapping-or-mismatched-windows'],
    [r=>r[2].scene.game.birth='9999','scene-identity-changed'],
    [r=>r[5].scene.desktop.hwnd='999','scene-identity-changed'],
    [r=>r[2].exposure.trajectory.controlledOffsetsMs=[0,4000,8000,12000,16000],'focus-control-schedule-changed'],
    [r=>r[2].exposure.sequence[1].role='game','invalid-alternating-workload'],
    [r=>r[2].exposure.trajectory.runs[1].lastOffsetMs-=300,'scene-transition-timing-drift'],
    [r=>r[2].hostPeakBounds.shift(),'invalid-host-bounds'],
    [r=>r[2].hostPeakBounds[0].upperScheduledMs=11,'invalid-host-bounds'],
    [r=>r[2].unboundCpuMs=1,'invalid-scheduler-coverage'],
];
for (const [mutate,reason] of rejects) {
    const invalid=structuredClone(input);mutate(invalid);
    assert.throws(()=>compareAutoMousePeaks(invalid,seals),{message:reason});
}
console.log(`PASS 3 host-bound comparison scenarios and ${rejects.length} named rejection cases; CPU acceptance=false`);
