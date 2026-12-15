import {resolveHwinfoBaseline,withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
// Native worker + uniform hub + real control consumer. Inert IO and virtual time.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import crypto from 'node:crypto';import {spawnSync} from 'node:child_process';import {createRequire} from 'node:module';import {pathToFileURL} from 'node:url';
const root=process.cwd().replaceAll('\\','/');
const currentOnly=process.argv[2]==='--current-only';
assert.equal(process.argv.length,currentOnly?3:2,'Expected --current-only or no arguments');
const explicit=process.env.YMCC_FRAME_FRESHNESS_OUT;
const historical=currentOnly?null:JSON.parse(fs.readFileSync(resolveHwinfoBaseline(
 process.env.YMCC_FRAME_FRESHNESS_BEFORE||path.resolve('../../../Build/Tasks/YMCC-Steam-HUD-Probe/frame-hardware-freshness-20261016/BEFORE-STALE-HARDWARE.json'),
 '47799de9f88e9fa0e0e08e942d38d009e7562578e2e56c51d8b0ea3edef8a258'),'utf8'));
const sourceFiles=['native/monitor_frame_output.h','native/main.cpp','src/bridge/monitorData.ts','src/bridge/monitorFpsHardware.ts','src/bridge/autofloat.ts','src/bridge/monitorDisplayFeed.ts','src/bridge/monitorFrameTime.ts','src/bridge/monitorControlFramerate.ts','tools/monitor_frame_hardware_freshness_selftest.cpp'];
function runFixture(evidence){
 const receipt=evidence&&path.join(evidence,'FRESHNESS-RESULT.json');
 if(receipt)assert(!fs.existsSync(receipt),'Refusing to overwrite existing frame freshness receipt');
 return withHwinfoFixtureOutput(undefined,'acquisition-frames-worker',async(out,env)=>{
for(const key of Object.keys(env))if(/^(CL|_CL_|LINK|_LINK_|LIBPATH|VSCMD_DEBUG)$/i.test(key))delete env[key];
fs.mkdirSync(`${out}/tests`);
const inputs=sourceFiles.map(file=>fs.readFileSync(path.join(root,file)));
const main=fs.readFileSync(root+'/native/main.cpp','utf8');
const start=main.indexOf('            frameOutput.bind(game.pid,game.processCreated,nowMs);');
const write=main.indexOf('                frameOutput.writePacketText(nowMs,monitorFpsText);',start);
const end=main.lastIndexOf('            if (game.pid && game.processCreated)',write);
assert(start>=0&&write>end&&end>start);
const sharedStart=main.indexOf('        const bool hasDisplayed = hw.displayedSensorIndex');
const sharedEnd=main.indexOf('        if (top) {',sharedStart);
assert(sharedStart>=0&&sharedEnd>sharedStart&&sharedEnd<start);
const branch='const bool fps=true, top=false;\n'+main.slice(sharedStart,sharedEnd)+main.slice(start,end);
assert.equal((branch.match(/\.hardwareMetrics\(/g)||[]).length,1);
assert(!/sampleRtss|observeRtss/.test(branch));
let code=fs.readFileSync(root+'/tools/monitor_frame_hardware_freshness_selftest.cpp','utf8');code=code.replace('// YMCC_HARDWARE_BRANCH',branch.trimEnd()).replace('"../deps/json/json.hpp"','"'+root+'/deps/json/json.hpp"').replace('"../native/monitor_frame_output.h"','"'+root+'/native/monitor_frame_output.h"').replace('"../native/monitor_presented_target.h"','"'+root+'/native/monitor_presented_target.h"');fs.writeFileSync(out+'/tests/native.cpp',code);fs.writeFileSync(out+'/tests/WORKER-HARDWARE-BRANCH.cpp',branch);
const vc='C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat',batch=out+'/tests/compile.bat';fs.writeFileSync(batch,calibrationToolchainPreamble(vc)+`cl /nologo /std:c++20 /EHsc /utf-8 /MT /O2 /DUNICODE /D_UNICODE /I"${root}/native" "${out}/tests/native.cpp" /Fo"${out}/tests/native.obj" /Fe"${out}/tests/native.exe"\r\nexit /b %ERRORLEVEL%\r\n`);
const c=spawnSync(process.env.ComSpec||'cmd.exe',['/d','/s','/c','""'+batch+'""'],{windowsVerbatimArguments:true,windowsHide:true,encoding:'utf8',timeout:60000,maxBuffer:3e6,cwd:out,env});fs.writeFileSync(out+'/tests/COMPILE.log',(c.stdout||'')+(c.stderr||''));assert.equal(c.status,0,c.stdout+c.stderr);const r=spawnSync(out+'/tests/native.exe',[out+'/NATIVE-FRESHNESS-RESULT.json'],{windowsHide:true,encoding:'utf8',timeout:15000,cwd:out,env});assert.equal(r.status,0,r.stdout+r.stderr);const native=JSON.parse(fs.readFileSync(out+'/NATIVE-FRESHNESS-RESULT.json','utf8'));assert(native.ok);
const auto=fs.readFileSync(root+'/src/bridge/autofloat.ts','utf8');function section(begin){const i=auto.indexOf(begin),j=auto.indexOf('\n}',i);assert(i>=0&&j>i);return auto.slice(i,j+2);}
const consumer=section('function statusFromSnapshot(');const {build,stop}=createRequire(root+'/package.json')('esbuild');const mocks={'./ipc':'export async function invoke(){return {ok:true}} export function on(){return()=>{}}','./api':'export const fs={};'};
const tempVars=['TEMP','TMP','TMPDIR'], backup=new Map(tempVars.map(key=>[key,process.env[key]]));
let b;
try {
 for(const key of tempVars)process.env[key]=env[key];
 b=await build({stdin:{resolveDir:root,loader:'ts',contents:`export * from './src/bridge/monitorData.ts';export * from './src/bridge/monitorFpsHardware.ts';export * from './src/bridge/monitorDisplayFeed.ts';export {fpsDisplayFresh} from './src/bridge/monitorFrameTime.ts';import {fpsHardwareProofFresh} from './src/bridge/monitorFpsHardware.ts';import {monitorProofFresh} from './src/bridge/monitorSnapshotSignals.ts';import {displayedFramerateForControl} from './src/bridge/monitorControlFramerate.ts';import {fpsDisplayFresh,fps1DisplayFresh} from './src/bridge/monitorFrameTime.ts';type MonitorSnapshotView=any;type FloatStatus=any;${consumer}\nexport {statusFromSnapshot};`},bundle:true,write:false,platform:'node',format:'esm',plugins:[{name:'inert-io',setup(x){x.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'m'}:undefined);x.onLoad({filter:/.*/,namespace:'m'},a=>({contents:mocks[a.path],loader:'ts'}));}}]});
} finally {
 stop();
 for(const [key,value] of backup)if(value===undefined)delete process.env[key];else process.env[key]=value;
}
const module=out+'/tests/under-test.mjs';fs.writeFileSync(module,b.outputFiles[0].text);const m=await import(pathToFileURL(module)+'?'+Date.now());
let now=200001,seq=0;const checks=[];const check=async(name,fn)=>{await fn();checks.push({name,ok:true});};
const base={ts:200000,fps:120,fps1:90,gpu:97,packagePower:31,game:'fixture',pid:77,processCreated:'99',fpsSource:'hwinfo-presented',fpsObservedAt:200000,fpsValidUntil:206000,fpsPollPeriodMs:3000,hardwareObservedAt:200000,hardwareValidUntil:206000,hardwarePollPeriodMs:3000};
const packet=(fps=base,patch={})=>({schema:1,available:true,session:1,relayEpoch:0,generation:1,seq:++seq,collectedAt:now,heartbeatAt:now,hwinfoOkAt:now,topActive:false,fpsActive:true,top:null,fps:JSON.stringify(fps),hwDown:false,...patch});const hub=()=>m.createMonitorDataHub({now:()=>now,invoke:async()=>({ok:true}),readTextFile:async()=>null,setTimer:()=>1,clearTimer(){}});
await check('RTSS FPS is rejected by the display freshness check',()=>{assert.equal(m.fpsDisplayFresh({...base,fpsSource:'rtss'},now),false);});
await check('healthy hardware metrics have independent proof',()=>{const h=hub(),v=h.admitDisplayPublication(packet());assert.equal(v.fps.gpu,97);assert.equal(v.fps.packagePower,31);assert.equal(v.fps.hardwareValidUntil,206000);});
await check('stale metrics are centrally aged while newer FPS is fresh',()=>{now=210001;const h=hub(),v=h.admitDisplayPublication(packet({...base,ts:210000,fpsObservedAt:210000,fpsValidUntil:215000}));assert.equal(v.fps.fps,120);assert.equal(v.fps.gpu,null);assert.equal(v.fps.packagePower,-1);assert.equal(v.fps.hardwareValidUntil,206000);});
await check('healthy HWiNFO metrics stay usable when only Presented FPS is absent',()=>{const h=hub(),v=h.admitDisplayPublication(packet({...base,ts:210000,fpsObservedAt:210000,fpsValidUntil:215000,hardwareObservedAt:210000,hardwareValidUntil:216000}));assert.equal(v.fps.gpu,97);assert.equal(v.fps.packagePower,31);});
await check('read failure withdraws metrics before their nominal expiry',()=>{now=200001;const v=hub().admitDisplayPublication(packet(base,{hwDown:true,hwinfoOkAt:null}));assert.equal(v.fps.gpu,null);assert.equal(v.fps.packagePower,-1);assert.equal(v.fps.fps,120);});
await check('top channel unhealthy also withdraws copied hardware values',()=>{const v=hub().admitDisplayPublication(packet(base,{topActive:true,top:JSON.stringify({ts:200000,hwDown:true})}));assert.equal(v.fps.gpu,null);assert.equal(v.fps.packagePower,-1);});
await check('repeated parse-cache reads do not renew original hardware proof',()=>{const h=hub();now=200001;let v=h.admitDisplayPublication(packet());assert.equal(v.fps.gpu,97);now=205999;v=h.admitDisplayPublication(packet());assert.equal(v.fps.gpu,97);now=206000;v=h.admitDisplayPublication(packet());assert.equal(v.fps.gpu,null);assert.equal(v.fps.hardwareObservedAt,200000);now=200001;v=h.admitDisplayPublication(packet());assert.equal(v.fps.gpu,97);});
await check('proof-only changes have different legacy display keys',()=>{now=200001;const h=hub(),a=h.admitDisplayPublication(packet()),b=h.admitDisplayPublication(packet({...base,hardwareObservedAt:199999,hardwareValidUntil:205999}));a.source=b.source='files';a.seq=b.seq=0;assert.notEqual(m.monitorSnapshotDisplayKey(a),m.monitorSnapshotDisplayKey(b));});
await check('malformed and incomplete proofs cannot obtain hardware validity',()=>{now=200001;for(const patch of [{hardwareObservedAt:'200000'},{hardwareValidUntil:'206000'},{hardwarePollPeriodMs:'3000'},{hardwarePollPeriodMs:-1},{hardwarePollPeriodMs:60001},{hardwareObservedAt:200002},{hardwareObservedAt:0},{hardwareValidUntil:200000},{hardwareValidUntil:206001},{hardwareValidUntil:Infinity},{hardwarePollPeriodMs:null},{hardwareObservedAt:{}},{hardwareValidUntil:undefined},{hardwareObservedAt:NaN}]){const v=hub().admitDisplayPublication(packet({...base,...patch}));assert.equal(v.fps.gpu,null,JSON.stringify(patch));assert.equal(v.fps.packagePower,-1);assert.equal(v.fps.fps,120);}});
await check('no malformed power becomes a measured zero',()=>{for(const value of [null,undefined,'31','bad',false,{},[],NaN,Infinity,-1,2001]){const v=hub().admitDisplayPublication(packet({...base,packagePower:value}));assert.equal(v.fps.packagePower,-1);assert.equal(v.fps.gpu,97);}const v=hub().admitDisplayPublication(packet({...base,packagePower:0,gpu:0}));assert.equal(v.fps.packagePower,0);assert.equal(v.fps.gpu,0);});
await check('old HWiNFO packets keep their bounded original hardware observation',()=>{const {hardwareObservedAt,hardwareValidUntil,hardwarePollPeriodMs,...prior}=base;now=200001;let v=hub().admitDisplayPublication(packet({...prior,fpsSource:'hwinfo-presented',fpsPollPeriodMs:3000}));assert.equal(v.fps.gpu,97);now=206000;v=hub().admitDisplayPublication(packet({...prior,ts:206000,fpsSource:'hwinfo-presented',fpsPollPeriodMs:3000}));assert.equal(v.fps.gpu,null);now=200001;v=hub().admitDisplayPublication(packet({...prior,fpsSource:'rtss'}));assert.equal(v.fps,null);});
await check('legacy pre-source packets retain healthy values within five seconds',()=>{now=200001;const fps={ts:200000,fps:120,fps1:90,gpu:97,packagePower:31,game:'fixture',pid:77};let v=hub().admitDisplayPublication(packet(fps));assert.equal(v.fps.gpu,97);now=205000;v=hub().admitDisplayPublication(packet(fps));assert.equal(v.fps.gpu,null);});
await check('control uses only Displayed proof and revalidates it at use',()=>{const originalNow=Date.now;try{
 const row=native.packets.find(p=>p.name==='worker-displayed-fallback').packet;
 const observedAt=row.fpsObservedAt,validUntil=row.fpsValidUntil;
 const displayedFramerate={source:row.fpsSource,fps:row.fps,fps1:row.fps1,pid:row.pid,processCreated:row.processCreated,game:row.game,observedAt,validUntil,pollPeriodMs:row.fpsPollPeriodMs};
 const view={fps:{...base},top:{ts:observedAt,gpuSelectionPresent:true,gpuUsagePct:97,tdpW:31,displayedFramerate},collectedAt:observedAt,heartbeatAt:observedAt,hwDown:false};
 Date.now=()=>validUntil-1;const accepted=m.statusFromSnapshot(view);assert.equal(accepted.fps,144);assert.equal(accepted.gpu,97);
 for(const source of ['rtss','hwinfo-presented'])assert.equal(m.statusFromSnapshot({...view,top:{...view.top,displayedFramerate:{...displayedFramerate,source}}}).idle,true);
 assert.equal(m.statusFromSnapshot({...view,hwDown:true}).idle,true);
 Date.now=()=>validUntil;assert.equal(m.statusFromSnapshot(view).idle,true);
 }finally{Date.now=originalNow;}});
await check('file fallback applies the same proof validation',async()=>{now=210001;const fps={...base,ts:210000,fpsObservedAt:210000,fpsValidUntil:215000},h=m.createMonitorDataHub({now:()=>now,invoke:async(cmd)=>{if(cmd==='monitor.snapshot')throw Error('unknown: monitor.snapshot');return {ok:true};},readTextFile:async(file)=>file.endsWith('fps-status.json')?JSON.stringify(fps):file.endsWith('fps-monitor.hb')?JSON.stringify({ts:now}):null,setTimer:()=>1,clearTimer(){}});const v=await h.read();assert(v);assert.equal(v.source,'files');assert.equal(v.fps.gpu,null);assert.equal(v.fps.packagePower,-1);assert.equal(v.fps.fps,120);});
const before=historical;if(before){assert.equal(before.rescued.gpu,97);assert.equal(before.rescued.packagePower,31);}await check('real worker correction expires at the original deadline in unified admission',()=>{
 const row=native.packets.find(p=>p.name==='worker-same-poll-correction');assert(row?.packet);
 now=row.at;const h=hub();const live=h.admitDisplayPublication(packet(row.packet));assert(m.fpsDisplayFresh(live.fps,now));assert.equal(live.fps.fps,130);
 now=row.packet.fpsValidUntil;assert.equal(m.fpsDisplayFresh(live.fps,now),false);
 const expired=native.packets.find(p=>p.name==='worker-expired-fps');assert(expired);
 now=expired.at;assert.equal(expired.packet,null);
});
const after=native.packets.find(p=>p.name==='expired-hardware').packet;assert.equal(after,null);
for(const [i,file] of sourceFiles.entries())assert(fs.readFileSync(path.join(root,file)).equals(inputs[i]),'Fixture input changed: '+file);
const allocations={steadyReceipts:native.steadyReceipts,steadyAllocations:native.steadyAllocations,idleBinds:native.idleBinds,idleAllocations:native.idleAllocations};
const result={ok:true,nativeChecks:native.checks.length,unifiedChecks:checks,...allocations,beforeReproduction:before?.rescued??null,afterReproduction:after,sources:Object.fromEntries(sourceFiles.map((file,i)=>[file,crypto.createHash('sha256').update(inputs[i]).digest('hex')])),scope:'Production native Output, exact worker hardware branch, unified snapshot/file admission and extracted production autofloat data consumer; deterministic inputs, no hardware polling or CPU benchmark. Automatic controller policy is outside this data-freshness regression.'};if(receipt)fs.writeFileSync(receipt,JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({ok:true,nativeChecks:result.nativeChecks,unifiedChecks:checks.length,...allocations}));
 });
}
if(explicit)await withHwinfoFixtureOutput(explicit,'acquisition-frames-worker-receipt',runFixture);
else await runFixture(null);
