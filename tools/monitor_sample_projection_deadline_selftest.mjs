// Deadline-aware reuse of genuine publisher-owned HUD inputs. No hardware,
// running application, new polling or CPU-percentage measurements.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';import{createRequire}from'node:module';
import { resolveHwinfoInput, resolveHwinfoOutput, withHwinfoFixtureOutput } from './fixtures/hwinfo_fixture_output.mjs';
const root = process.cwd();
const requestedOutput = process.env.YMCC_SAMPLE_PROJECTION_OUT;
const keepBundles = process.argv.length === 3 && process.argv[2] === '--keep-bundles';
assert(process.argv.length === 2 || (keepBundles && requestedOutput), 'Use --keep-bundles with YMCC_SAMPLE_PROJECTION_OUT');
const task = requestedOutput || '../../../Build/Tasks/YMCC-Monitor-Data-Stability-20261018';
const baseline = resolveHwinfoInput(process.env.YMCC_SAMPLE_PROJECTION_BEFORE ??
  path.join(task, 'Before/src/bridge/monitorHudSampleSource.ts'));
const artifactNames = ['before.mjs', 'after.mjs', 'RESULT.json', 'SOURCE-PINS.json'];
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
assert(fs.statSync(baseline).size <= 1024*1024, 'Projection baseline exceeds 1 MiB');
const beforeSha = digest(fs.readFileSync(baseline));
async function replay(directory) {
const out = directory && path.join(directory,'projection');
let owner;
if (out) {
  if (!fs.existsSync(out)) fs.mkdirSync(out);
  owner = fs.lstatSync(resolveHwinfoOutput(out),{bigint:true});
  for (const name of artifactNames) {
    assert(!fs.lstatSync(path.join(out, name), { throwIfNoEntry: false }), `Artifact already exists: ${name}`);
  }
}
const {build}=createRequire(root+'/package.json')('esbuild'),modules={},pins={},checks=[];
const bundles = new Map(), bundlePins = {};
const check=async(name,fn)=>{await fn();checks.push(name);};
globalThis.__hudProjectionWork={before:0,after:0};
for(const side of ['before','after']){
 const result=await build({stdin:{resolveDir:root,loader:'ts',contents:"export * from './src/bridge/monitorHudSampleSource';export {hudFromUniformSnapshot} from './src/bridge/monitorHudModel';export {isOwnedMonitorDisplaySnapshot,__fixtureOwn} from './src/bridge/monitorData';"},bundle:true,write:false,platform:'node',format:'esm',metafile:true,plugins:[{name:'isolated-projection-proof',setup(b){
  b.onLoad({filter:/monitorHudSampleSource\.ts$/},a=>({contents:fs.readFileSync(side==='before'?baseline:a.path,'utf8'),loader:'ts',resolveDir:path.dirname(a.path)}));
  b.onLoad({filter:/monitorHudModel\.ts$/},a=>({contents:fs.readFileSync(a.path,'utf8').replace('const values: HudData[\'values\'] = {};',`globalThis.__hudProjectionWork.${side}++;const values: HudData['values'] = {};`),loader:'ts',resolveDir:path.dirname(a.path)}));
  b.onLoad({filter:/monitorData\.ts$/},a=>({contents:fs.readFileSync(a.path,'utf8')+'\nexport function __fixtureOwn(value:MonitorSnapshotView|null){return ownDisplaySnapshot(value);}\n',loader:'ts',resolveDir:path.dirname(a.path)}));
  const mocks={'./ipc':'export const isNativeRuntime=false;export const invoke=async()=>{throw Error("fixture forbids IPC")};export const on=()=>()=>{};','./api':'export const fs={};','./monitorAppliedTdp':'export const subscribeMonitorTdpState=()=>()=>{};export const advanceMonitorTdpDisplay=()=>{};'};
  b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'inert'}:undefined);b.onLoad({filter:/.*/,namespace:'inert'},a=>({contents:mocks[a.path],loader:'ts'}));
 }}]});
 const bundle = result.outputFiles[0].text;
 bundlePins[side] = {sha256:digest(bundle),bytes:Buffer.byteLength(bundle)};
 if (keepBundles) bundles.set(side,bundle);
 modules[side] = await import('data:text/javascript;base64,' + Buffer.from(bundle).toString('base64'));
pins[side]=Object.fromEntries(Object.keys(result.metafile.inputs).filter(p=>fs.existsSync(p)).map(p=>[p,crypto.createHash('sha256').update(fs.readFileSync(side==='before'&&p.replaceAll('\\','/').endsWith('src/bridge/monitorHudSampleSource.ts')?baseline:p)).digest('hex')]));
}
const base=1700000000000,applied={mode:'dc',status:'applied',watts:30,proof:'write-ack',revision:7,confirmedAt:base};
function view(at=base){return{schema:1,session:3,relayEpoch:1,generation:5,seq:10,collectedAt:at,heartbeatAt:at,hwinfoOkAt:at,topActive:true,fpsActive:true,hwDown:false,source:'snapshot',top:{ts:at-1000,hwDown:false,tdpW:28,tempC:67,cpuUsage:42,cpuUsageValid:true,cpuUsageTs:at,freqMhz:4300,cpuVoltageV:1.1,coreUsage:Object.freeze([10,40,70,0]),coreLabels:Object.freeze(['#1','#2','#3','#4']),coreUsageTs:at,gpuSelectionPresent:true,gpuUsagePct:65,gpuName:'same selected GPU',gpuPowerW:60,gpuClockMhz:1700,gpuTempC:61,gpuVoltageV:.85,gpuMemoryUsedMb:6144,gpuMemoryAvailableMb:10240,gpuMemoryTotalMb:16384,gpuMemoryLoadPct:37.5,physicalMemoryUsedMb:8192,physicalMemoryAvailableMb:24576,physicalMemoryTotalMb:32768,physicalMemoryLoadPct:25,networkDownMBps:0,networkUpMBps:4,hasBattery:true,ac:0,batteryPercent:65,batteryStatusTs:at,batteryPowerValid:true,batteryPowerTs:at-2000,chargeW:-30,batteryPowerEstimated:true,batteryTimeValid:true,batteryTimeTs:at-2000,remainMin:90,batteryTimeEstimated:true,fpsLimit:120,fpsLimitValid:true,fpsLimitSource:'rtss-global',fpsLimitTs:at-1000,fanEnabled:true,fanSpeedPercent:76,fanSpeedValid:true,fanSpeedSource:'ymcc-fan-target',fanSpeedTs:at-2500,fileReadMBps:0,fileWriteMBps:8,fileSystemTs:at-3000,fileSystemSource:'windows-filesystem-disk-activity'},fps:{ts:at-2000,pid:2077,processCreated:'123456789',game:'fixture',fps:100,fpsSource:'hwinfo-presented',fpsObservedAt:at-2000,fpsValidUntil:at+3000,fpsPollPeriodMs:0,fps1:70,fps1Source:'hwinfo-presented-1percent-low',fps1ObservedAt:at-4000,fps1ValidUntil:at+1000,fps1PollPeriodMs:0,gpu:65,packagePower:28,frametime:10,frameTimeTs:at-1000,frameTimeSource:'rtss-current-frame',frameTimeValidUntil:at+4000,frameTimePollPeriodMs:0,frameTimes:Object.freeze([9,11,10])}};}
async function harness(side,{snapshot=view(),tdp={...applied},clock=false,owned=true,at=base}={}){
 const m=modules[side];let now=at,listener=null,tdpListener=null,logoListener=null,current=owned?m.__fixtureOwn(snapshot):snapshot;const counts={acquires:0,releases:0,reads:0,subscriptions:0,tdpSubscriptions:0,logos:0};
 const source=m.createHudSampleSource({now:()=>now,canReuseSnapshot:m.isOwnedMonitorDisplaySnapshot,subscribeSnapshot:fn=>{listener=fn;counts.subscriptions++;fn(current);return()=>{listener=null;counts.subscriptions--;}},subscribeTdp:fn=>{tdpListener=fn;counts.tdpSubscriptions++;fn(tdp);return()=>{tdpListener=null;counts.tdpSubscriptions--;}},subscribeGameLogo:fn=>{logoListener=fn;counts.logos++;return()=>{logoListener=null;counts.logos--;}},readOnce:async()=>{counts.reads++;return current;},acquire:()=>{counts.acquires++;return()=>{counts.releases++;}}});source.setClockEnabled(clock);const stop=source.acquire();await Promise.resolve();await Promise.resolve();
 return{source,counts,stop,setNow:n=>{now=n;},emit(value){current=owned?m.__fixtureOwn(value):value;listener(current);},emitTdp:value=>tdpListener(value),emitLogo:image=>logoListener?.(image),snapshot:()=>current,now:()=>now};
}
await check('external Object.freeze cannot grant sole-publisher ownership',async()=>{const m=modules.after,v=view();assert(!m.isOwnedMonitorDisplaySnapshot(v));Object.freeze(v.top);Object.freeze(v.fps);Object.freeze(v);assert(!m.isOwnedMonitorDisplaySnapshot(v));assert(m.isOwnedMonitorDisplaySnapshot(m.__fixtureOwn(structuredClone(view()))));assert(m.isOwnedMonitorDisplaySnapshot(null));});
let work;
await check('1000 repeated reads of one admitted snapshot reuse one projection without any new reads or demands',async()=>{
 const runs={};for(const side of ['before','after']){const h=await harness(side);globalThis.__hudProjectionWork[side]=0;let first,last;for(let i=0;i<1000;i++){h.setNow(base+i);last=h.source.sample();if(i===0)first=last;}runs[side]={projections:globalThis.__hudProjectionWork[side],counts:{...h.counts},first,last};h.stop();assert.equal(h.counts.releases,1);assert.equal(h.counts.subscriptions,0);assert.equal(h.counts.tdpSubscriptions,0);}
 assert.equal(runs.before.projections,1000);assert.equal(runs.after.projections,1);assert.deepEqual(runs.after.first,runs.before.first);assert.deepEqual(runs.after.last,runs.before.last);assert.deepEqual(runs.after.counts,runs.before.counts);assert.equal(runs.after.counts.reads,1);assert.equal(runs.after.counts.acquires,1);work={before:runs.before.projections,after:runs.after.projections,reads:runs.after.counts.reads,demands:runs.after.counts.acquires};
});
await check('realistic5Hz duplicate samples preserve values and only recompute at the next proof deadline',async()=>{const h=await harness('after');globalThis.__hudProjectionWork.after=0;const first=h.source.sample();assert.equal(first.values.fps1,70);for(const delta of [200,400,600,800]){h.setNow(base+delta);assert.equal(h.source.sample(),first);}assert.equal(globalThis.__hudProjectionWork.after,1);h.setNow(base+1000);const next=h.source.sample();assert.notEqual(next,first);assert.equal(next.values.fps1,null);assert.equal(next.values.fps,100);assert.equal(globalThis.__hudProjectionWork.after,2);h.stop();});
await check('all independent deadline boundaries and genuine zero values stay exactly equivalent to the old projection',async()=>{
 const a=await harness('before'),b=await harness('after');for(const delta of [0,999,1000,1001,2999,3000,3499,3500,3999,4000,4999,5000,5999,6000,6001,50000]){a.setNow(base+delta);b.setNow(base+delta);assert.deepEqual(b.source.sample(),a.source.sample(),'deadline '+delta);}a.stop();b.stop();
});
await check('source switch changes FPS target and contents immediately even when all numeric readings match',async()=>{const h=await harness('after'),first=h.source.sample(),next=view();next.session=4;next.fps.pid=99;next.fps.processCreated='999';h.emit(next);const sample=h.source.sample();assert.notEqual(sample,first);assert.notEqual(sample.fpsTarget,first.fpsTarget);assert.equal(sample.values.fps,first.values.fps);h.stop();});
await check('fresh high-frequency HWiNFO packets are never suppressed by the projection cache',async()=>{const h=await harness('after');globalThis.__hudProjectionWork.after=0;for(let i=0;i<30;i++){const next=view(base+i*200);next.fps.fps=60+i;next.seq+=i;h.setNow(base+i*200);h.emit(next);assert.equal(h.source.sample().values.fps,60+i);}assert.equal(globalThis.__hudProjectionWork.after,30);h.stop();});
await check('clock mode changes and each minute boundary invalidate a cached software-only projection',async()=>{const at=base-base%60000+59999,h=await harness('after',{snapshot:null,at,clock:true});const first=h.source.sample();h.setNow(at+1);const next=h.source.sample();assert.notEqual(next.values.clock,first.values.clock);h.source.setClockEnabled(false);assert.equal(h.source.sample().values.clock,null);h.source.setClockEnabled(true);assert.equal(h.source.sample().values.clock,next.values.clock);h.stop();});
await check('wall clock rollback cannot retain values projected at a later instant',async()=>{const a=await harness('before'),b=await harness('after');for(const delta of [0,900,700,800,1000]){a.setNow(base+delta);b.setNow(base+delta);assert.deepEqual(b.source.sample(),a.source.sample());}a.stop();b.stop();});
await check('AC/DC, failed write and changed effective watts are visible immediately',async()=>{const h=await harness('after'),state={...applied};h.emitTdp(state);assert.equal(h.source.sample().values.tdpLimit,30);state.watts=45;assert.equal(h.source.sample().values.tdpLimit,45);state.status='failed';state.proof=null;assert.equal(h.source.sample().values.tdpLimit,null);h.emitTdp({...applied,mode:'ac',watts:65,revision:8});assert.equal(h.source.sample().values.tdpLimit,65);h.stop();});
await check('logo change and disabling logo invalidate reuse without sensor acquisition',async()=>{const h=await harness('after');h.source.setGameLogoEnabled(true);h.emitLogo('fixture-logo-A');assert.equal(h.source.sample().gameLogo,'fixture-logo-A');h.emitLogo('fixture-logo-B');assert.equal(h.source.sample().gameLogo,'fixture-logo-B');h.source.setGameLogoEnabled(false);assert.equal(h.source.sample().gameLogo,undefined);assert.equal(h.counts.reads,1);assert.equal(h.counts.acquires,1);h.stop();assert.equal(h.counts.logos,0);});
await check('an externally mutable snapshot remains on the validating projection path',async()=>{const h=await harness('after',{owned:false}),snapshot=h.snapshot();assert.equal(h.source.sample().values.cpuPower,28);h.setNow(base+1);snapshot.top.tdpW=17;assert.equal(h.source.sample().values.cpuPower,17);h.stop();});
await check('shared owned results cannot be corrupted by a display consumer',async()=>{const h=await harness('after'),first=h.source.sample();assert(Object.isFrozen(first)&&Object.isFrozen(first.values)&&Object.isFrozen(first.freshUntil)&&Object.isFrozen(first.coreUsage)&&Object.isFrozen(first.frameTimes));assert.equal(Reflect.set(first.values,'cpuPower',999),false);h.setNow(base+200);const next=h.source.sample();assert.equal(first,next);assert.equal(next.values.cpuPower,28);h.stop();});
await check('final release drops the projection and a new acquire cannot revive its prior session',async()=>{const h=await harness('after'),old=h.source.sample();h.stop();const inactive=h.source.sample();assert.notEqual(inactive,old);assert.equal(inactive.values.fps,undefined);assert.equal(h.source.users(),0);});
const result={ok:true,passed:checks.length,checks,work,scope:'Actual uniform ownership proof and HUD sample source; virtual wall clock and fixture snapshots, no live hardware, installed program or CPU percentage claim.'};
assert.equal(digest(fs.readFileSync(resolveHwinfoInput(baseline))),beforeSha,'Projection baseline changed');
if (out) {
  const current = fs.lstatSync(resolveHwinfoOutput(out),{bigint:true});
  assert(current.ino===owner.ino && current.dev===owner.dev && current.birthtimeNs===owner.birthtimeNs,
    'Refusing to publish into replaced projection directory');
  const outputs = [...bundles].map(([side,bundle])=>[side+'.mjs',bundle]);
  outputs.push(['SOURCE-PINS.json',JSON.stringify(pins,null,2)],
    ['RESULT.json',JSON.stringify({...result,beforeSha,bundlePins,keepBundles},null,2)]);
  for (const [,bytes] of outputs) assert(Buffer.byteLength(bytes)<=1024*1024,'Projection artifact exceeds 1 MiB');
  for (const [name,bytes] of outputs) fs.writeFileSync(path.join(out,name),bytes,{flag:'wx'});
}
console.log(JSON.stringify(result, null, 2));
}
if (requestedOutput) await withHwinfoFixtureOutput(requestedOutput,'hud-projection-deadline',replay);
else await replay(null);
