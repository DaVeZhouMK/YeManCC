// Compile frozen/current production Output; compare every serialized packet.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import crypto from 'node:crypto';import {spawnSync} from 'node:child_process';
import {resolveHwinfoBaseline,withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd().replaceAll('\\','/');
const selection=process.argv[2]??'--paired';
assert(process.argv.length<=3&&['--paired','--before-only','--current-only'].includes(selection),'Invalid frame reuse selector');
const explicit=process.env.YMCC_FRAME_REUSE_OUT;
const baseline=selection==='--current-only'?null:resolveHwinfoBaseline(
 process.env.YMCC_FRAME_REUSE_BEFORE||path.resolve('../../../Build/Tasks/YMCC-Steam-HUD-Probe/frame-hardware-object-reuse-20261016/before/native/monitor_frame_output.h'),
 '005fa08ecd66272c0fbe1b4c61731af18bc63f4048d228fdb75e83a61499877b');
function runFixture(evidence){
const receipt=evidence&&path.join(evidence,'REUSE-RESULT.json');
if(receipt)assert(!fs.existsSync(receipt),'Refusing to overwrite existing frame reuse receipt');
return withHwinfoFixtureOutput(undefined,'frame-reuse',(out,env)=>{
for(const key of Object.keys(env))if(/^(CL|_CL_|LINK|_LINK_|LIBPATH|VSCMD_DEBUG)$/i.test(key))delete env[key];
const vc='C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat',results={};
const fixture=path.join(root,'tools/monitor_frame_hardware_reuse_selftest.cpp'),fixtureBytes=fs.readFileSync(fixture);
const check=(result,stage)=>{if(result.error)throw result.error;assert.equal(result.status,0,`${stage}\n${result.stdout??''}${result.stderr??''}`);};
const writeReceipt=result=>{if(receipt)fs.writeFileSync(receipt,JSON.stringify(result,null,2)+'\n',{flag:'wx'});};
for(const side of selection==='--current-only'?['after']:selection==='--before-only'?['before']:['before','after']){
    const dir=out+'/'+side;fs.mkdirSync(dir);
    const source=side==='before'?baseline:root+'/native/monitor_frame_output.h';
    const bytes=fs.readFileSync(source),sha=crypto.createHash('sha256').update(bytes).digest('hex');
    if(side==='before')assert.equal(sha,'005fa08ecd66272c0fbe1b4c61731af18bc63f4048d228fdb75e83a61499877b');
    fs.writeFileSync(dir+'/selected_frame_output.h',bytes);
    const batch=dir+'/compile.bat';
    fs.writeFileSync(batch,`@echo off\r\ncall "${vc}" >nul\r\nif errorlevel 1 exit /b %ERRORLEVEL%\r\ncl /nologo /std:c++20 /EHsc /utf-8 /MT /O2 /DUNICODE /D_UNICODE ${side==='after'?'/DYMCC_CURRENT_FRAME_CONTRACT ':''}/DYMCC_FRAME_OUTPUT_HEADER=\\"selected_frame_output.h\\" /I"${dir}" /I"${root}/native" "${root}/tools/monitor_frame_hardware_reuse_selftest.cpp" /Fo"${dir}/reuse.obj" /Fe"${dir}/reuse.exe"\r\nexit /b %ERRORLEVEL%\r\n`);
    const c=spawnSync(process.env.ComSpec||'cmd.exe',['/d','/s','/c','""'+batch+'""'],{windowsVerbatimArguments:true,encoding:'utf8',windowsHide:true,timeout:45000,maxBuffer:3e6,cwd:dir,env});fs.writeFileSync(dir+'/COMPILE.log',(c.stdout||'')+(c.stderr||''));check(c,`${side} compile`);
    const r=spawnSync(dir+'/reuse.exe',[dir+'/RESULT.json'],{encoding:'utf8',windowsHide:true,timeout:15000,cwd:dir,env});fs.writeFileSync(dir+'/RUN.log',(r.stdout||'')+(r.stderr||''));check(r,`${side} run`);
    results[side]=JSON.parse(fs.readFileSync(dir+'/RESULT.json','utf8'));assert(results[side].ok);
    assert(fs.readFileSync(source).equals(bytes)&&fs.readFileSync(fixture).equals(fixtureBytes),'Frame reuse source changed');
    results[side].sourceSha256=sha;
    console.log(JSON.stringify({side,checks:results[side].checks,packets:results[side].packetComparisons,workloads:results[side].workloads}));
}
if(selection==='--current-only'){
    const r=results.after;
    assert(r.checks===r.cases.length&&r.cases.every(c=>c.ok)&&r.packetComparisons===1942&&r.trace.length===r.packetComparisons);
    assert.equal(r.workloads.length,4);
    for(const w of r.workloads){assert.equal(w.calls,300);assert.equal(w.allocations,0);assert.equal(w.allocatedBytes,0);}
    for(const row of r.trace){
        assert.deepEqual(JSON.parse(row.packetBytes),row.packet);
        assert.equal(row.wireBytes,row.packet===null?'':row.packetBytes,`Output wire bytes differed at ${row.label} (${row.at})`);
    }
    writeReceipt({ok:true,selection,baselineStatus:'NOT_RUN',checks:r.checks,packetComparisons:r.packetComparisons,wireBytesEqual:true,workloads:r.workloads,sourceSha256:r.sourceSha256,timingOrCpuPercentageMeasured:false});
}else if(selection==='--before-only'){
    const r=results.before;
    writeReceipt({ok:true,selection,checks:r.checks,packetComparisons:r.packetComparisons,workloads:r.workloads,sourceSha256:r.sourceSha256});
}else{
    assert.equal(results.before.trace.length,results.after.trace.length);
    let proofFieldsAdded=0,expiredHardwareWithdrawals=0,invalidHardwareWithdrawals=0;
    for(let i=0;i<results.after.trace.length;++i){
        const prior=results.before.trace[i],next=results.after.trace[i];
        assert.equal(next.label,prior.label);assert.equal(next.at,prior.at);assert.equal(next.rescue,prior.rescue);
        if(next.packet===null){assert.equal(prior.packet,null);assert.equal(next.packetBytes,prior.packetBytes);continue;}
        assert(prior.packet!==null);
        const expected=structuredClone(prior.packet),actual=structuredClone(next.packet);
        const proof=['hardwareObservedAt','hardwareValidUntil','hardwarePollPeriodMs'];
        if(proof.some(k=>k in actual)){
            assert(proof.every(k=>Number.isSafeInteger(actual[k])&&actual[k]>=0));
            assert(actual.hardwareObservedAt>0&&actual.hardwareValidUntil>actual.hardwareObservedAt);
            const budget=Math.max(5000,Math.min(60000,Math.max(500,actual.hardwarePollPeriodMs))+3000);
            assert(actual.hardwareValidUntil-actual.hardwareObservedAt<=budget);++proofFieldsAdded;
        }
        const changed=actual.gpu!==expected.gpu||actual.packagePower!==expected.packagePower;
        assert.deepEqual(next.hardwareInput,prior.hardwareInput);
        if(changed){
            const expired=actual.hardwareObservedAt>0&&next.at>=actual.hardwareValidUntil;
            if(actual.gpu!==expected.gpu){
                assert.equal(actual.gpu,null);
                assert(expired || (prior.hardwareInput && (prior.hardwareInput.gpu===null || prior.hardwareInput.gpu<0 || prior.hardwareInput.gpu>100)));
                expected.gpu=null;
            }
            if(actual.packagePower!==expected.packagePower){
                assert.equal(actual.packagePower,-1);
                assert(expired || (prior.hardwareInput && (prior.hardwareInput.power===null || prior.hardwareInput.power<0 || prior.hardwareInput.power>=2000)));
                expected.packagePower=-1;
            }
            if(expired)++expiredHardwareWithdrawals;else ++invalidHardwareWithdrawals;
        }
        for(const key of proof)delete actual[key];
        assert.deepEqual(actual,expected,'non-hardware packet field changed at '+next.label);
        // Values above are compared semantically and invalid/expired changes
        // require explicit proof. Preserve exact bytes for every other field.
        const stripHardware=text=>text.replace(/,"hardware(?:ObservedAt|ValidUntil|PollPeriodMs)":-?[0-9]+/g,'').replace(/,"gpu":(?:-?[0-9]+(?:\.[0-9]+)?|null)/,'').replace(/,"packagePower":(?:-?[0-9]+(?:\.[0-9]+)?|null)/,'');
        assert.equal(stripHardware(next.packetBytes),stripHardware(prior.packetBytes),'serialized FPS/LOW/curve/identity changed at '+next.label);
    }
    assert(proofFieldsAdded>0);
    const before=results.before.workloads,after=results.after.workloads;
    assert.equal(before.length,after.length);
    const objectSizeDelta=after[0].outputObjectBytes-before[0].outputObjectBytes;
    assert(objectSizeDelta>=0&&objectSizeDelta<=256);
    for(let i=0;i<after.length;++i){assert.equal(after[i].calls,300);assert.equal(after[i].allocations,0);assert(after[i].allocations<before[i].allocations);assert.equal(after[i].outputObjectBytes-before[i].outputObjectBytes,objectSizeDelta)}
    writeReceipt({ok:true,checks:results.after.checks,packetComparisons:results.after.packetComparisons,serializedFpsLowCurveAndIdentityIdentical:true,independentProofPackets:proofFieldsAdded,expiredHardwareWithdrawals,invalidHardwareWithdrawals,objectSizeDelta,before:before,after:after,sourceSha256:{before:results.before.sourceSha256,after:results.after.sourceSha256},realHardwareOrRtssReads:false,timingOrCpuPercentageMeasured:false});
}
 });
}
if(explicit)withHwinfoFixtureOutput(explicit,'frame-reuse-receipt',runFixture);
else runFixture(null);
