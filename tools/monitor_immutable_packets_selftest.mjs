// Real pre-change/current monitor modules. Synthetic data and work counts only.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import {resolveHwinfoBaseline,withMonitorModelOutput,importMonitorBundle,monitorReportJson} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd(),baseline = path.resolve(process.env.YMCC_IMMUTABLE_PACKET_INPUT || '../../../Build/Tasks/YMCC-Steam-HUD-Probe/monitor-immutable-packets-20261016/before');
const historicalSources = {
  "src/bridge/monitorCoreTiles.ts": "38930378d6a121c95ff8126767fcfc4e7ea9b7e391d462e7e3dd669b9cb6bfa5",
  "src/bridge/monitorFrameTime.ts": "7e2241c64896da62aab7c1358e86b14f6728a4d8f95d4b691a01512bfaa26ec0",
  "src/bridge/monitorHudModel.ts": "d8ea9504d9246476ec2ee3cad0277d92c7e42a2d6fa4e4aff3fbeb45525e3891",
  "src/bridge/monitorData.ts": "1584aca5833c0a05a42d95ac8605a419a286bf82ebff82e7e5677bff0453bf39",
  "src/bridge/monitorHudFreshness.ts": "8c7d3b00631d0f202cd92d611b4f048793472a2d285c18020f63aba4a13bbf78",
  "src/bridge/monitorHudRenderer.ts": "72c2ac1d613bf30a3ad66c23dacc06d625797d9f0f51c65b51d84d09c71a49b4"
};
const currentOnly=process.argv.length===3&&process.argv[2]==='--current-only';
assert(currentOnly||process.argv.length===2);
if(!currentOnly)for (const [relative, digest] of Object.entries(historicalSources))
  resolveHwinfoBaseline(path.join(baseline, relative), digest);
await withMonitorModelOutput(process.env.YMCC_IMMUTABLE_PACKET_OUT, 'immutable-packets', async task => {
let bundleId = 0;

const {build}=createRequire(path.join(root,'package.json'))('esbuild'),pins={};
const blank=()=>({metricReads:0,arrayComparisons:0,curveComparisons:0});globalThis.__immutablePacketOps={before:blank(),after:blank()};
async function load(side){
 const base=side==='before'?baseline:root;
 const plugin={name:'immutable-packet-'+side,setup(b){
  b.onResolve({filter:/^\.\/(ipc|api)$/},a=>({path:a.path,namespace:'inert'}));
  b.onLoad({filter:/.*/,namespace:'inert'},a=>({contents:a.path==='./ipc'?'export async function invoke(){throw Error("no IO")}export function on(){return()=>{}}':'export const fs={};',loader:'ts'}));
  b.onResolve({filter:/^(?:\.{1,2}\/|@\/)/},a=>{const p=a.path.startsWith('@/')?path.join(base,'src',a.path.slice(2)):path.resolve(a.resolveDir,a.path);const find=s=>[s,s+'.ts'].find(f=>fs.existsSync(f)&&fs.statSync(f).isFile());let file=find(p);if(!file&&side==='before'&&!path.relative(baseline,p).startsWith('..'))file=find(path.join(root,path.relative(baseline,p)));return file?{path:file}:undefined;});
  b.onLoad({filter:/monitor(?:CoreTiles|FrameTime|HudModel|Data)\.ts$/},a=>{
   let text=fs.readFileSync(a.path,'utf8');pins[side]??={};pins[side][path.basename(a.path)]=crypto.createHash('sha256').update(text).digest('hex');
   const c=k=>'globalThis.__immutablePacketOps.'+side+'.'+k;
   if(a.path.endsWith('monitorHudModel.ts'))text=text.replaceAll('left![i]','(++'+c('arrayComparisons')+', left![i])').replaceAll('a.values[metric.id]','(++'+c('metricReads')+', a.values[metric.id])');
   if(a.path.endsWith('monitorFrameTime.ts'))text=text.replace('Object.is(previous![i], times[start+i])','(++'+c('curveComparisons')+', Object.is(previous![i], times[start+i]))');
   return {contents:text,loader:'ts',resolveDir:path.dirname(a.path)};
  });
 }};
 const contents=['monitorHudModel','monitorFrameTime','monitorCoreTiles','monitorData','monitorHudFreshness'].map(n=>'export * from '+JSON.stringify(path.join(base,'src/bridge',n+'.ts'))+';').join('\n');
 const bundle=await build({stdin:{contents,loader:'ts',resolveDir:root},bundle:true,write:false,platform:'node',format:'esm',plugins:[plugin]});
 ;return importMonitorBundle(bundle,'model-'+(++bundleId));
}
const before=currentOnly?null:await load('before'),after=await load('after'),checks=[],operations={};
const check=(name,fn)=>{fn();checks.push(name);};
const at=200000,now=200001;
const raw=m=>({...m.makeHudFixture(),coreLabels:Array.from({length:16},(_,i)=>'CPU '+i),freshUntil:{hardware:206000,cpuUsage:206000,fps:205000,fps1:205000,cores:206000,frametime:205000,batteryStatus:206000,batteryPower:206000,batteryTime:206000,fpsLimit:206000,fan:206000,fileSystem:206000,gpu:206000},frameTimes:Array.from({length:120},(_,i)=>8+i%4)});
const targets=d=>[d,d.values,d.freshUntil,d.coreUsage,d.coreLabels,d.coreClocks,d.frameTimes];
check('pre-change returned owned packet can bypass validation after mutations; current packet is deeply immutable',()=>{
 if(before){const old=before.boundedHudData(raw(before));old.values.cpuPower=Infinity;old.freshUntil.hardware=999999999;old.frameTimes[0]=-10;old.coreUsage[0]=140;
 assert.equal(before.boundedHudData(old),old);assert.equal(old.values.cpuPower,Infinity);assert.equal(old.frameTimes[0],-10);}
 const d=after.boundedHudData(raw(after)),saved=structuredClone(d);
 for(const t of targets(d)){assert(Object.isFrozen(t));assert.throws(()=>{t.extra=1;},TypeError);}
 for(const mutate of [()=>{d.values.cpuPower=Infinity;},()=>{d.freshUntil.hardware=999999999;},()=>{d.frameTimes[0]=-10;},()=>{d.coreUsage[0]=140;},()=>{d.coreLabels[0]='changed';},()=>{d.coreClocks.push(99);},()=>{d.stale=true;}])assert.throws(mutate,TypeError);
 assert.deepEqual(d,saved);assert.equal(after.boundedHudData(d),d);operations.mutationBypass={before:before?true:null,after:false};
});
check('missing malformed and empty arrays also produce immutable children',()=>{for(const value of [undefined,null,false,[],[0]]){const d=after.boundedHudData({...raw(after),coreUsage:value,coreLabels:value,coreClocks:value,frameTimes:value});for(const t of targets(d))assert(Object.isFrozen(t));}});
check('raw inputs remain mutable and isolated; future raw changes are normalized again',()=>{const source=raw(after),d=after.boundedHudData(source);for(const t of targets(source))assert.equal(Object.isFrozen(t),false);source.values.cpuPower=35;source.freshUntil.hardware=202000;source.coreUsage[0]=75;source.coreLabels[0]=' CPU 7 ';source.frameTimes[0]=9;assert.equal(d.values.cpuPower,28.4);assert.equal(d.coreUsage[0],31);const n=after.boundedHudData(source);assert.equal(n.values.cpuPower,35);assert.equal(n.coreUsage[0],75);assert.equal(n.coreLabels[0],'CPU 7');assert.equal(n.frameTimes[0],9);assert.equal(n.freshUntil.hardware,202000);});
check('external frozen getters cannot alter admitted cores or labels, including the legacy label marker',()=>{
 let core=20,label='CPU 0';const cores=Object.freeze(Object.defineProperty([20],'0',{get:()=>core,enumerable:true})),labels=Object.freeze(Object.defineProperty(['CPU 0'],'0',{get:()=>label,enumerable:true}));
 const old=before&&before.boundedHudData({...raw(before),coreUsage:cores,coreLabels:labels}),d=after.boundedHudData({...raw(after),coreUsage:cores,coreLabels:labels}),marked=after.markCoreUsageLabels(labels);
 assert.notEqual(marked,labels);core=140;label='invalid '.repeat(30);if(before)assert.equal(old.coreUsage[0],140);assert.equal(d.coreUsage[0],20);assert.equal(d.coreLabels[0],'CPU 0');assert.equal(marked[0],'CPU 0');assert.equal(after.coreUsageLabels(marked,1),marked);
});
check('stale overrides and structured cloning preserve values without transferring ownership',()=>{const d=after.boundedHudData(raw(after)),stale=after.boundedHudData(d,true);assert.notEqual(stale,d);assert.equal(stale.stale,true);assert(Object.isFrozen(stale));assert.equal(stale.coreUsage,d.coreUsage);assert.equal(stale.frameTimes,d.frameTimes);const copy=structuredClone(d);copy.values.cpuPower=40;assert.equal(d.values.cpuPower,28.4);const n=after.boundedHudData(copy);assert.equal(n.values.cpuPower,40);assert(Object.isFrozen(n));if(before)assert.deepEqual(JSON.parse(JSON.stringify(d)),JSON.parse(JSON.stringify(before.boundedHudData(raw(before)))));});
check('HUD-history ownership cannot bypass strict presented-frame validation',()=>{const history=after.boundedFrameTimeValues([0,10001,8]);assert(Object.isFrozen(history));assert.equal(after.boundedFrameTimeValues(history),history);const p={fps:120,pid:2077,frametime:8,frameTimeSource:'hwinfo-presented-avg',frameTimeTs:at,frameTimeValidUntil:205000,frameTimePollPeriodMs:0,frameTimes:history};assert.deepEqual(after.presentedFrameTime(p).frameTimes,[null,null,8]);assert.deepEqual(after.presentedFrameTime(p,true).frameTimes,[null,null,8]);});
function uniform(m){const core=Array.from({length:128},(_,i)=>i%101),top={ts:at,tdpW:30,tempC:65,hwDown:false,cpuUsage:20,coreUsage:core,coreLabels:core.map((_,i)=>'CPU '+i),coreUsageTs:at,hasBattery:false},fps={ts:at,fps:120,fps1:90,pid:2077,processCreated:'123456789',fpsSource:'hwinfo-presented',fpsObservedAt:at,fpsValidUntil:205000,fpsPollPeriodMs:0,frametime:11,frameTimeSource:'hwinfo-presented-avg',frameTimeTs:at,frameTimeValidUntil:205000,frameTimePollPeriodMs:0,frameTimes:Array.from({length:120},(_,i)=>8+i%4)};const h=m.createMonitorDataHub({now:()=>now,invoke:async()=>({ok:true}),readTextFile:async()=>{throw Error('no files')},setTimer:()=>1,clearTimer(){}}),v=h.admitDisplayPublication({schema:1,available:true,session:1,generation:1,seq:1,relayEpoch:0,collectedAt:at,heartbeatAt:at,hwinfoOkAt:at,topActive:true,fpsActive:true,hwDown:false,top:JSON.stringify(top),fps:JSON.stringify(fps)});return {h,v,d:m.boundedHudData(m.hudFromUniformSnapshot(v,now))};}
check('raw packet and mutable curve controls exercise all comparison counters',()=>{
 const a=raw(after),b=structuredClone(a),curve=after.createFrameTimeCurveCache();
 curve(a.frameTimes);
 globalThis.__immutablePacketOps.after=blank();
 assert(after.sameHudData(a,b));
 curve(b.frameTimes);
 const work={...globalThis.__immutablePacketOps.after};
 assert(work.arrayComparisons>=120&&work.metricReads>0);
 assert.equal(work.curveComparisons,120);
 operations.raw=work;
});
check('200 repeated owned-packet comparisons skip scalar and array scans',()=>{for(const [side,m]of Object.entries(currentOnly?{after}:{before,after})){const {d}=uniform(m);globalThis.__immutablePacketOps[side]=blank();for(let i=0;i<200;i++)assert(m.sameHudData(d,d));operations[side]??={};operations[side].samePacket={...globalThis.__immutablePacketOps[side]};}if(before)assert(operations.before.samePacket.metricReads>0);if(before)assert(operations.before.samePacket.arrayComparisons>50000);assert.equal(operations.after.samePacket.metricReads,0);assert.equal(operations.after.samePacket.arrayComparisons,0);});
check('distinct packets sharing truly owned arrays skip array scans without skipping changed scalar checks',()=>{for(const [side,m]of Object.entries(currentOnly?{after}:{before,after})){const {d}=uniform(m),other=m.boundedHudData({...d});globalThis.__immutablePacketOps[side]=blank();for(let i=0;i<200;i++)assert(m.sameHudData(d,other));operations[side].sharedArrays={...globalThis.__immutablePacketOps[side]};const changed=m.boundedHudData({...other,values:{...other.values,cpuPower:45}});assert.equal(m.sameHudData(d,changed),false);}if(before)assert(operations.before.sharedArrays.arrayComparisons>50000);assert.equal(operations.after.sharedArrays.arrayComparisons,0);assert(operations.after.sharedArrays.metricReads>0);});
check('immutable HUD curve cache avoids 120-point scans; mutable and frozen external getters remain observable',()=>{for(const [side,m]of Object.entries(currentOnly?{after}:{before,after})){const d=m.boundedHudData(raw(m)),cached=m.createFrameTimeCurveCache(),first=cached(d.frameTimes);globalThis.__immutablePacketOps[side]=blank();for(let i=0;i<200;i++)assert.equal(cached(d.frameTimes),first);operations[side].curve={...globalThis.__immutablePacketOps[side]};}if(before)assert.equal(operations.before.curve.curveComparisons,24000);assert.equal(operations.after.curve.curveComparisons,0);
 const cached=after.createFrameTimeCurveCache(),mutable=[8,9,10],first=cached(mutable);mutable[0]=16;assert.notEqual(cached(mutable),first);assert.deepEqual(cached(mutable),after.frameTimeCurve(mutable));let value=8;const external=Object.freeze(Object.defineProperty([8,9,10],'0',{get:()=>value,enumerable:true}));const old=cached(external);value=32;assert.notEqual(cached(external),old);assert.deepEqual(cached(external),after.frameTimeCurve(external));
});
check('expiry still clears each family and does not mutate or renew the immutable packet',()=>{const d=uniform(after).d,saved=structuredClone(d),aged=after.ageHudData(d,206001);assert.equal(aged.values.cpuPower,null);assert.equal(aged.values.fps,null);assert.equal(aged.values.frametime,null);assert.deepEqual(aged.frameTimes,[]);assert.deepEqual(aged.coreUsage,[]);assert.deepEqual(d,saved);const n=after.boundedHudData(aged);for(const t of targets(n))if(t)assert(Object.isFrozen(t));assert.equal(n.freshUntil.fps,d.freshUntil.fps);});
let seed=0x161026;const random=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return seed>>>0;},values=[undefined,null,0,.9,1,8,100,101,10001,-1,Infinity,NaN,'8',false];
check('1000 raw/scalar/sparse fixtures retain normalized values, freshness and complete array semantics',()=>{for(let i=0;i<1000;i++){const d=raw(before??after);for(const metric of (before??after).HUD_METRICS)if(random()%3===0)d.values[metric.id]=values[random()%values.length];d.coreUsage=Array.from({length:random()%200},()=>values[random()%values.length]);d.frameTimes=Array.from({length:random()%240},()=>values[random()%values.length]);d.coreClocks=[0,NaN,4];if(i%2&&d.frameTimes.length)delete d.frameTimes[random()%d.frameTimes.length];if(i%3&&d.coreClocks.length)delete d.coreClocks[1];d.coreLabels=Array.from({length:random()%140},()=>random()%2?' CPU 0 ':' X '.repeat(30));d.source=i%2?'fixture':'ymcc-uniform';if(currentOnly){
   if(i%3===0)d.fpsSource='hwinfo-presented';
   else if(i%3===1)d.fpsSource='invalid';
   else delete d.fpsSource;
  }
  const saved=structuredClone(d);const bounded=after.boundedHudData(d);
 if(before)assert.deepEqual(bounded,before.boundedHudData(d));
 else{
  const admitted=i%3===0||(i%3===2&&d.source==='fixture');
  const expectedFresh={...d.freshUntil};
  if(!admitted){
   for(const key of ['fps','fps1','frametime']){delete expectedFresh[key];assert.equal(bounded.values[key],null);}
  }
  assert.deepEqual(bounded.frameTimes,admitted?d.frameTimes.slice(0,120).map(x=>Number.isFinite(x)&&x>=0?x:null):[]);
  assert.deepEqual(bounded.coreUsage,d.coreUsage.slice(0,128).map(x=>Number.isFinite(x)&&x>=0&&x<=100?x:null));
  for(const part of targets(bounded))if(part)assert(Object.isFrozen(part));
  assert.deepEqual(bounded.freshUntil,expectedFresh);
 }assert.deepEqual(d,saved);}});
check('mutable same-reference objects never gain the owned comparison shortcut',()=>{let reading=1;const d=raw(after);Object.defineProperty(d.values,'cpuPower',{get:()=>reading++,enumerable:true});assert.equal(after.sameHudData(d,d),false);const a=raw(after),b=structuredClone(a);b.frameTimes[10]+=2;assert.equal(after.sameHudData(a,b),false);const cached=after.createFrameTimeCurveCache();for(let i=0;i<100;i++){const times=Array.from({length:random()%180},()=>values[random()%values.length]);assert.deepEqual(cached(times),(before??after).frameTimeCurve(times));}});
for(const [name,pin]of Object.entries(pins.after))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'src/bridge',name))).digest('hex'),pin,'Source changed during verification');
const result={ok:true,currentOnly,cases:checks.length,checks,operations,sourcePins:pins,scope:currentOnly?'Current immutable packet checks. No historical comparison.':'Frozen actual pre-change/current modules and unified hub; synthetic inputs and deterministic helper work counts. No live hardware, installed app, game or CPU percentage measurement.'};if(task)fs.writeFileSync(path.join(task,'IMMUTABLE-PACKET-RESULT.json'),monitorReportJson(result),{flag:'wx'});console.log(JSON.stringify({...result,checks:undefined},null,2));

});
