import assert from 'node:assert/strict';
import { readExposure } from './Read-MouseForegroundExposure.mjs';
import { readAutoMousePeakArm } from './Read-AutoMousePeakArm.mjs';
import { createHash } from 'node:crypto';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const begin = Date.parse('2026-12-08T00:00:00Z');
const window = {formatVersion:1, profileMode:'Scheduling', heldAlive:true, pid:100,
    birthFileTime:'134410977959564396', diskImageSha256:'a'.repeat(64),
    beginUtc:new Date(begin).toISOString(), endUtc:new Date(begin+20000).toISOString()};
const plan = {exeSha256:window.diskImageSha256, backend:'ymcc',
    game:{pid:200,birth:'134410978959564396',hwnd:'10100'},
    desktop:{pid:300,birth:'134410975959564396',hwnd:'10200'},
    sequence:['game','desktop','game','desktop','game']};
const row = (i,role,edit={}) => ({event:'mouse-mode-context',pid:window.pid,
    writerProcessCreation100ns:window.birthFileTime,observedAt:begin+i*1000,sequence:i,
    mode:'auto',backend:'ymcc',pending:false,powerLifecycle:'ready',powerGeneration:17,
    foregroundCategory:role==='game'?'game':'ordinary',foregroundCreated:plan[role].birth,
    foregroundWindow:plan[role].hwnd,foregroundPid:plan[role].pid,classificationRulesEpoch:2,
    gameTargetPid:plan.game.pid,gameObservation:'complete',requestedOn:role!=='game',
    policyReason:role==='game'?'game_foreground':'desktop_foreground',...edit});
const good=plan.sequence.map((role,i)=>row(i+1,role));
const run=(rows, p=plan, w=window)=>readExposure(w,p,rows);
let checks=0;
const reject=async(rows,error,p,w)=>{await assert.rejects(run(rows,p,w),{message:error});++checks;};
const result=await run([
    row(0,'game'), {...row(1,'game'),writerProcessCreation100ns:'134410977959564397'}, good[0],
    {...row(2,'game'),sequence:2,cachedWindowSample:true},
    {...row(3,'game'),sequence:3,foregroundCategory:undefined,foregroundCreated:undefined,mouseEmptyForegroundV1:1},
    ...good.slice(1).map((r,i)=>({...r,sequence:i+4,observedAt:r.observedAt+2000})),
]);
assert.deepEqual(result.sequence.map(x=>x.role),plan.sequence);
assert.deepEqual([result.foreignRows,result.outsideRows,result.cached,result.unclassified,result.cpuAcceptance],[1,1,1,1,false]);++checks;
const change=(i,kv)=>good.map((r,j)=>j===i?{...r,...kv}:r);
await reject(change(0,{mode:'on'}),'auto-backend-not-observed');
await reject(change(0,{backend:'joyxoff'}),'auto-backend-not-observed');
await reject(change(0,{pending:true}),'auto-backend-not-observed');
await reject(change(1,{foregroundCategory:'',foregroundCreated:'0',policyReason:'steamdeck_managed'}),'auto-mouse-owned-by-steam');
await reject(change(1,{cachedWindowSample:true,provider:'steam'}),'auto-mouse-owned-by-steam');
const foreignSteam={...good[0],provider:'steam',writerProcessCreation100ns:'134410977959564397'};
const outsideSteam={...row(0,'game'),provider:'steam'};
assert.deepEqual((await run([outsideSteam,foreignSteam,...good])).sequence.map(r=>r.role),plan.sequence);++checks;
await reject(change(1,{powerLifecycle:'resuming'}),'power-boundary-in-window');
await reject(change(1,{powerGeneration:18}),'power-boundary-in-window');
await reject(change(1,{classificationRulesEpoch:3}),'game-rules-unqualified-or-changed');
await reject(change(1,{foregroundCreated:'134410975959564397'}),'unplanned-classified-foreground');
await reject(change(1,{foregroundWindow:'10201'}),'unplanned-classified-foreground');
await reject(change(1,{foregroundPid:301}),'unplanned-classified-foreground');
await reject(change(2,{gameObservation:'pending'}),'wrong-foreground-classification');
await reject(change(2,{gameTargetPid:201}),'wrong-foreground-classification');
await reject(change(2,{requestedOn:true}),'wrong-foreground-classification');
await reject(change(2,{cachedWindowSample:true}),'missing-classification-transitions');
await reject(change(2,{observedAt:begin+10}),'native-publication-order');
await reject(change(2,{observedAt:undefined}),'native-publication-clock-missing');
await reject(change(2,{sequence:2}),'native-publication-order');
await reject(change(4,{observedAt:begin+20000}),'missing-classification-transitions');
await reject([row(1,'desktop'),...good.slice(1)],'unexpected-classification-sequence');
await reject(good,'unbound-scheduling-writer',plan,{...window,diskImageSha256:'b'.repeat(64)});
await reject(good,'unbound-scheduling-writer',plan,{...window,profileMode:'Samples'});
await reject(good,'invalid-foreground-identities',{...plan,desktop:plan.game});
await reject(good,'expected-alternating-sequence',{...plan,sequence:plan.sequence.slice(1)});
const qpcStart = 100000;
const trajectoryWindow = {...window, beginQpc:qpcStart, endQpc:qpcStart+20000, qpcFrequency:1000,
    foregroundTrajectory:{version:1, gameBirth:plan.game.birth, desktopBirth:plan.desktop.birth,
        samples:Array.from({length:200}, (_, i) => {
            const {pid,hwnd} = plan[plan.sequence[Math.floor(i/40)]];
            return {qpc:qpcStart+i*100+50,pid,hwnd,gameAlive:true,desktopAlive:true};
        })}};
const timed = good.map((r,i)=>({...r,observedAt:begin+1000+4000*i}));
const qualified = await readExposure(trajectoryWindow,plan,timed,{requireTrajectory:true});
assert.equal(qualified.trajectory.status,'SAMPLED_ALTERNATING_FOREGROUND');
assert.equal(qualified.cpuAcceptance,false);++checks;
await assert.rejects(readExposure(window,plan,timed,{requireTrajectory:true}),{message:'missing-foreground-trajectory-clock'});++checks;
for (const [mutate,message] of [
    [w=>w.qpcFrequency=2000,'foreground-clock-span-mismatch'],
    [w=>w.foregroundTrajectory.samples.splice(10,4),'foreground-sample-gap-or-order'],
    [w=>w.foregroundTrajectory.samples[20].desktopAlive=false,'foreground-process-exited'],
    [w=>w.foregroundTrajectory.samples[20].hwnd='999','unexpected-physical-foreground'],
    [w=>w.foregroundTrajectory.desktopBirth='999','unexpected-physical-foreground'],
    [w=>Object.assign(w.foregroundTrajectory.samples[20],{pid:plan.desktop.pid,hwnd:plan.desktop.hwnd}),'physical-foreground-sequence-mismatch'],
]) {
    const w=structuredClone(trajectoryWindow);mutate(w);await reject(timed,message,plan,w);
}
await reject(good,'classification-outside-physical-foreground',plan,trajectoryWindow);
const offsets=[0,4000,8000,12000,16000];
const scheduledPlan={...plan,focusOffsetsMs:offsets};
const driven=structuredClone(trajectoryWindow);
driven.foregroundTrajectory.controlledSchedule=plan.sequence.map((role,i)=>({role,offsetMs:offsets[i]}));
assert.equal((await run(timed,scheduledPlan,driven)).status,'AUTO_CLASSIFICATION_RECEIPTS_MATCHED');++checks;
await reject(timed,'controlled-focus-schedule-mismatch',scheduledPlan,trajectoryWindow);
await reject(timed,'controlled-focus-schedule-mismatch',{...scheduledPlan,focusOffsetsMs:[0,4000,8050,12000,16000]},driven);
// Synthetic file join only: the offline gate consumes replay output, not ETL events.
const temp = await mkdtemp(path.join(os.tmpdir(),'ymcc-auto-arm-'));
const own = new Set();
const put = async (name,data) => {
    const file = path.join(temp,name); own.add(file); await writeFile(file,data); return file;
};
const json = (name,data) => put(name,JSON.stringify(data,null,4));
try {
    const etlBytes = 'synthetic ETL SHA fixture';
    const etl = await put('YMCC-CPU.etl',etlBytes);
    const hash = createHash('sha256').update(etlBytes).digest('hex');
    const id = {peakSweep:true, profile:'YmccCpuScheduling.Verbose.File', profileSha256:'c'.repeat(64),
        pid:window.pid, birthFileTime:window.birthFileTime, diskImageSha256:window.diskImageSha256,
        imagePath:path.join(temp,'YeManCC.exe'), instanceName:`YMCC-CPU-${path.basename(temp)}`};
    const stop = {onlyOwnInstanceStopped:id.instanceName, traceSaved:true, exitCode:0, path:etl, sha256:hash};
    const replay = {etl, sha256:hash, eventsLost:0, report:{targetPid:window.pid, rootImage:{path:id.imagePath},
        beginUtc:window.beginUtc,endUtc:window.endUtc,status:'PARTIAL_INTERVAL_OBSERVED_PEAKS_ONLY',
        logicalProcessors:16,unboundCpuMs:7,unobservedCpuMs:0,hostPeakBoundsStatus:'LOWER_KNOWN_HOST_UPPER_ALL_UNRESOLVED',
        hostPeakBounds:[10,25,100,250].map(windowMs=>({windowMs,lowerScheduledMs:1,upperScheduledMs:2}))}};
    await json('IDENTITY.json',id);
    const longWindow=structuredClone(trajectoryWindow);
    longWindow.endQpc=qpcStart+60000;longWindow.endUtc=new Date(begin+60000).toISOString();
    longWindow.foregroundTrajectory.samples=Array.from({length:600},(_,i)=>{
        const {pid,hwnd}=plan[plan.sequence[Math.floor(i/120)]];
        return {qpc:qpcStart+i*100+50,pid,hwnd,gameAlive:true,desktopAlive:true};
    });
    assert.ok(JSON.stringify(longWindow,null,4).length > 65536);
    replay.report.endUtc=longWindow.endUtc;
    await json('PEAK-SWEEP-WINDOW.json',longWindow);
    const index=await json('PEAKS.json',replay);
    const stopName='WPR-STOP.json';await json(stopName,stop);
    const planFile=await json('PLAN.json',plan);
    const log=await put('native.log',good.map((r,i)=>JSON.stringify({...r,observedAt:begin+1000+i*12000})).join('\n')+'\n');
    const join=()=>readAutoMousePeakArm(temp,index,planFile,[log]);
    const result=await join();
    assert.equal(result.trace.sha256,hash);assert.equal(result.exposure.trajectory.samples,600);
    assert.equal(result.schedulerCoverage,'PARTIAL_INTERVAL_OBSERVED_PEAKS_ONLY');assert.equal(result.cpuAcceptance,false);++checks;
    const badReplay=async (edit,error)=>{
        const bad=structuredClone(replay);edit(bad);await json('PEAKS.json',bad);
        await assert.rejects(join(),{message:error});await json('PEAKS.json',replay);++checks;
    };
    await badReplay(r=>r.report.targetPid++,'replay-writer-or-window-mismatch');
    await badReplay(r=>r.eventsLost=1,'trace-stop-binding-mismatch');
    await badReplay(r=>r.report.status='COMPLETE_SCHEDULER_INTERVAL','scheduler-coverage-mismatch');
    await badReplay(r=>r.report.hostPeakBounds[0].upperScheduledMs=0,'host-peak-bounds-invalid');
    await json(stopName,{...stop,onlyOwnInstanceStopped:'another-owner'});
    await assert.rejects(join(),{message:'trace-stop-binding-mismatch'});++checks;
    await json(stopName,stop);
    await put('YMCC-CPU.etl','tampered synthetic ETL SHA fixture');
    await assert.rejects(join(),{message:'etl-sha-mismatch'});++checks;
} finally {
    for (const file of own) await unlink(file);
    await rmdir(temp);
}
console.log(`PASS ${checks} foreground receipt checks; CPU acceptance=false`);
