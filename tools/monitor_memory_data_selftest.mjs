// Sole native payload -> unified facade -> two wire contracts. No hardware collectors.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {resolveHwinfoInput,withMonitorModelOutput,importMonitorBundle} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd(),out=path.resolve(process.env.YMCC_MONITOR_MEMORY_OUT||'../../../Build/Tasks/YMCC-Steam-HUD-Probe/memory-network-fs-20261012');const {build}=createRequire(path.join(root,'package.json'))('esbuild');const file=resolveHwinfoInput(path.join(out,'NATIVE-MEMORY-PAYLOADS.json'));
assert(fs.statSync(file).size<=8*1024**2,'oversize native memory evidence');
const input=JSON.parse(fs.readFileSync(file,'utf8'));
// A partial or repeated native receipt must not shrink the test suite.
const required=new Set(`ram-triplet
ram-derived-load-with-unit-conversion
prefer-actual-load-over-derived-rounding
virtual-never-physical
invalid-pair-not-clamped
invalid-no-maximum-average-fallback
conflicting-physical-load-derived-from-coherent-capacity
conflicting-capacity-tuple-stays-unknown
conflicting-selected-GPU-load-derived-from-coherent-capacity
gpu-MB-vs-percent-no-iGPU-dGPU-fusion
dGPU-0-preferred-coherent-group
D3D-allocation-not-invented-physical-VRAM
network-current-KB-to-MB
single-coherent-active-adapter-not-summed
bit-rates-converted-not-treated-as-bytes
invalid-unit-rate-unavailable
virtual-committed-GB-conversion
actual-zero-is-valid
HW-down-keeps-independent-filesystem
filesystem-cumulative-deltas-to-MBps`.split('\n'));
const seen=new Set();
assert(Array.isArray(input));
for(const row of input){
 assert(row && typeof row.name==='string' && row.top && typeof row.top==='object' && !Array.isArray(row.top));
 assert(!seen.has(row.name),'duplicate native sample: '+row.name);
 seen.add(row.name);
 required.delete(row.name);
}
assert.equal(required.size,0,'missing native samples: '+[...required].join(', '));
const b=await withMonitorModelOutput(null,'memory-data',()=>build({stdin:{resolveDir:root,loader:'ts',contents:`export * from './src/bridge/monitorHudModel.ts';export * from './src/bridge/monitorHudFreshness.ts';export * from './src/bridge/monitorDisplayFeed.ts';export * from './src/bridge/monitorData.ts';export * from './src/bridge/desktopHudProtocol.ts';export * from './src/bridge/monitorHudProtocol.ts';`},bundle:true,platform:'node',format:'esm',write:false,alias:{'@':path.join(root,'src')},plugins:[{name:'no-IO',setup(b){const mocks={'./ipc':'export const isNativeRuntime=false;export const invoke=async()=>{throw Error("no IO")};export const on=()=>()=>{}','./api':'export const fs={};export const windowApi={};','./monitorAppliedTdp':'export const advanceMonitorTdpDisplay=()=>{};export const subscribeMonitorTdpState=()=>()=>{};'};b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:null);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'ts'}));}}]}));
const m=await importMonitorBundle(b,'memory-data');
const now=1700000000000,prefs=m.normalizeMonitorOutput({ymcc:{fields:m.hudDataPresetFields('detailed')}}),cases=[];const test=(name,fn)=>{fn();cases.push(name);};const by=name=>input.find(i=>i.name===name).top;
const view=top=>m.createMonitorDataHub({now:()=>now,invoke:async()=>{throw Error('no IO')},readTextFile:async()=>{throw Error('no secondary reader')},setTimer:()=>1,clearTimer(){}}).admitDisplayPublication({schema:1,available:true,session:1,generation:1,seq:1,collectedAt:now,topActive:true,fpsActive:false,hwDown:top.hwDown,top:JSON.stringify(top),fps:null});
const wires=d=>[m.admitDesktopHudFrame({type:'desktop-hud',protocol:1,hudId:1,nonce:'memory-fixture-token',seq:1,expiresAt:now+6000,show:true,preferences:prefs,data:d},1,'memory-fixture-token',now,0)?.data,m.admitHudFrame({type:'hud',protocol:1,runId:'a'.repeat(32),session:'memory-fixture-token',seq:1,operation:1,expiresAt:now+6000,show:false,game:null,preferences:prefs,data:d},'a'.repeat(32),now,0)?.data];
for(const sample of input)test('native '+sample.name+' through both exact display protocols',()=>{const d=m.hudFromUniformSnapshot(view(sample.top),now);for(const packet of wires(d)){assert(packet);for(const id of ['ramUsed','ramTotal','ramAvailable','ramUsage','vramUsed','vramTotal','vramAvailable','vramUsage','netDown','netUp','diskRead','diskWrite'])assert.equal(packet.values[id]??null,d.values[id]??null);}});
test('Physical Used+Available derive total and usage; direct Load wins',()=>{const d=m.hudFromUniformSnapshot(view(by('ram-triplet')),now);assert.equal(d.values.ramUsed,8);assert.equal(d.values.ramAvailable,24);assert.equal(d.values.ramTotal,32);assert.equal(d.values.ramUsage,25);assert.equal(m.hudFromUniformSnapshot(view(by('prefer-actual-load-over-derived-rounding')),now).values.ramUsage,24.9);const fallback=m.hudFromUniformSnapshot(view({ts:now,hwDown:false,physicalMemoryUsedMb:8192,physicalMemoryAvailableMb:24576}),now);assert.equal(fallback.values.ramUsage,25);});
test('GPU same-name percent and MB never coerce into each other; selected device capacities consistent',()=>{const d=m.hudFromUniformSnapshot(view(by('gpu-MB-vs-percent-no-iGPU-dGPU-fusion')),now);assert.equal(d.values.vramUsed,5734/1024);assert.equal(d.values.vramAvailable,10650/1024);assert.equal(d.values.vramTotal,16);assert.equal(d.values.vramUsage,35);assert.equal(m.hudFromUniformSnapshot(view(by('D3D-allocation-not-invented-physical-VRAM')),now).values.vramUsed,null);});
test('FileSystem snapshot survives HWiNFO-down; own expiry independent of FPS',()=>{let d=m.hudFromUniformSnapshot(view(by('HW-down-keeps-independent-filesystem')),now);assert.equal(d.values.diskRead,5);assert.equal(d.values.diskWrite,2);assert.equal(d.values.ramUsed,undefined);assert.equal(d.stale,false);d={...d,values:{...d.values,fps:117},freshUntil:{...d.freshUntil,fps:now+6000},stale:false};const aged=m.ageHudData(d,now+5999);assert.equal(aged.values.diskRead,5);assert.equal(m.ageHudData(d,now+6000).values.diskRead,null);});
test('Network is HWiNFO current rate and cannot borrow fresh filesystem/FPS timestamp',()=>{const d=m.hudFromUniformSnapshot(view({...by('network-current-KB-to-MB'),ts:now-6000,fileReadMBps:4,fileWriteMBps:0,fileSystemTs:now,fileSystemSource:'windows-filesystem-disk-activity'}),now);assert.equal(d.values.netDown,undefined);assert.equal(d.values.diskRead,4);});
test('Malformed percent/rate/null/string/source/future stamps never displayed as zero',()=>{for(const v of [null,'85',true,-1,Infinity,NaN,101]){const d=m.hudFromUniformSnapshot(view({ts:now,hwDown:false,physicalMemoryLoadPct:v,gpuMemoryLoadPct:v}),now);assert.equal(d.values.ramUsage,null);assert.equal(d.values.vramUsage,null);}for(const patch of [{fileSystemSource:'hwinfo'},{fileSystemTs:now+1},{fileSystemTs:now-6000},{fileSystemTs:'1700000000000'},{fileReadMBps:'8'},{fileReadMBps:1e6+1}]){const d=m.hudFromUniformSnapshot(view({...by('filesystem-cumulative-deltas-to-MBps'),...patch}),now);assert.equal(d.values.diskRead,null);}});
test('zero RAM usage and idle network/filesystem are real measurements; missing means unknown',()=>{const d=m.hudFromUniformSnapshot(view(by('actual-zero-is-valid')),now);assert.equal(d.values.ramUsage,0);assert.equal(d.values.netDown,0);assert.equal(m.hudVisibleFields(prefs.ymcc.fields,d,true).ramUsage,true);assert.equal(m.hudVisibleFields(prefs.ymcc.fields,d,true).diskRead,false);});
test('legacy used+total derives available/ratio; used-only must not guess total',()=>{const d=m.hudFromUniformSnapshot(view({ts:now,hwDown:false,physicalMemoryUsedMb:8192,physicalMemoryTotalMb:32768,gpuMemoryUsedMb:2048}),now);assert.equal(d.values.ramAvailable,24);assert.equal(d.values.ramUsage,25);assert.equal(d.values.vramTotal,null);assert.equal(d.values.vramUsage,null);});
test('40 independent toggles; detailed enables supported metrics except current time; saved switches survive',()=>{assert.equal(m.HUD_METRICS.length,40);assert.deepEqual(['minimal','standard','detailed'].map(x=>Object.values(m.hudDataPresetFields(x)).filter(Boolean).length),[3,23,39]);assert.equal(m.hudDataPresetFields('detailed').clock,false);for(const retired of ['cpuPeak','cpuPeakBar'])assert(!Object.hasOwn(m.hudDataPresetFields('detailed'),retired));assert(m.HUD_METRICS.every(metric=>!metric.ready||metric.id==='clock'||m.hudDataPresetFields('detailed')[metric.id]));for(const id of ['ramUsage','vramUsage','ramUsageBar','vramUsageBar']){assert(prefs.ymcc.fields[id]);assert.equal(m.normalizeMonitorOutput({ymcc:{fields:{[id]:false}}}).ymcc.fields[id],false);}});
test('bounded child admission disallows negative/out-of-range/source-without-deadline',()=>{const d=m.boundedHudData({...m.makeHudFixture(),source:'ymcc-uniform',freshUntil:{hardware:now+6000,fileSystem:now+6000},values:{ramUsage:101,vramUsage:-1,ramUsed:-1,netDown:-1,diskRead:1e6+1}});for(const id of ['ramUsage','vramUsage','ramUsed','netDown','diskRead'])assert.equal(d.values[id],null);assert.equal(m.boundedHudData({...m.makeHudFixture(),source:'ymcc-uniform'}).values.diskRead,null);});
test('hardware stale floor is never bypassed by software/fileSystem expiry',()=>{const v=view({...by('ram-triplet'),ts:now-6000,fileSystemTs:now,fileReadMBps:0,fileSystemSource:'windows-filesystem-disk-activity'});const d=m.hudFromUniformSnapshot(v,now);assert.equal(d.values.ramUsage,undefined);assert.equal(d.values.diskRead,0);});
test('seq-zero display dedup includes all memory/network/fileSystem values and source clocks',()=>{const v=view(by('ram-triplet'));v.seq=0;for(const key of ['physicalMemoryAvailableMb','physicalMemoryLoadPct','gpuMemoryLoadPct','networkDownMBps','fileReadMBps','fileSystemTs'])assert.notEqual(m.monitorSnapshotDisplayKey(v),m.monitorSnapshotDisplayKey({...v,top:{...v.top,[key]:1}}));});
{
 let n=now;const pub=(top,seq=1)=>({schema:1,available:true,session:1,relayEpoch:0,generation:1,seq,collectedAt:n,topActive:true,fpsActive:false,hwDown:false,top:JSON.stringify(top),fps:null});const initial={...by('ram-triplet'),fileReadMBps:4,fileWriteMBps:0,fileSystemTs:now,fileSystemSource:'windows-filesystem-disk-activity'};
 const hub=m.createMonitorDataHub({now:()=>n,invoke:async(cmd,a)=>cmd==='monitor.takeover'?{ok:true,cleaned:true}:cmd==='monitor.snapshot'?pub(initial):{ok:true,top:a?.top===true,fps:a?.fps===true},readTextFile:async()=>{throw Error('no second reader')},setTimer:()=>1,clearTimer(){}});
 const flush=async()=>{for(let i=0;i<12;i++)await Promise.resolve()};const off=hub.acquire('memory',{top:true});await flush();off();await flush();n+=1000;
 const old=hub.admitDisplayPublication(pub({...initial,ts:n},2));assert(old.top);assert.equal(old.top.fileSystemTs,0);assert.equal(old.top.fileReadMBps,null);
 const current=hub.admitDisplayPublication(pub({...initial,ts:now-1000,fileSystemTs:n},3));assert(current.top);assert.equal(current.top.ts,0);assert.equal(current.top.hwDown,true);const d=m.hudFromUniformSnapshot(current,n);assert.equal(d.values.diskRead,4);assert.equal(d.values.ramUsed,undefined);cases.push('stop floor rejects old fileSystem sample; preserves only new independent IO without reviving old memory');
}
console.log(JSON.stringify({ok:true,passed:cases.length,cases,noIO:true}));
