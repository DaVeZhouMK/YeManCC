// Current before/after ownership, validation and array work counts. Synthetic
// unified packets only; no source readers, native app, game or CPU timing.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {resolveHwinfoBaseline,withMonitorModelOutput,importMonitorBundle,monitorReportJson} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd(),baseline = path.resolve(process.env.YMCC_OWNED_ARRAY_INPUT || '../../../Build/Tasks/YMCC-Steam-HUD-Probe/monitor-owned-arrays-20261016/before');
const historicalSources = {
  "src/bridge/monitorCoreTiles.ts": "75f4652862e0ed3d90e18f230977518ae95f0dbf72ba9654569d39212e174de3",
  "src/bridge/monitorFrameTime.ts": "221380ea701442cb9c54f31a34742c06a69df354a7dcfebb74a0ab73077d8ce5",
  "src/bridge/monitorData.ts": "39420aa4269e797e55b87c48adf1888075f25acd1276c98e1d1ef14571362f81",
  "src/bridge/monitorHudModel.ts": "9cb59477c60308a7013fc2a065e427a1ac6c3f2b58c471baf28f71170bc0755f"
};
const currentOnly=process.argv.length===3&&process.argv[2]==='--current-only';
assert(currentOnly||process.argv.length===2);
if(!currentOnly)for (const [relative, digest] of Object.entries(historicalSources))
  resolveHwinfoBaseline(path.join(baseline, relative), digest);
await withMonitorModelOutput(process.env.YMCC_OWNED_ARRAY_OUT, 'owned-arrays', async task => {
let bundleId = 0;
const req=createRequire(path.join(root,'package.json')),{build}=req('esbuild'),pins={};
const blank=()=>({coreValidationReads:0,frameCopies:0,frameAdmissionReads:0});globalThis.__ownedArrayWork={before:blank(),after:blank()};
async function load(side){const base=side==='before'?baseline:root;const plugin={name:'owned-array-replay-'+side,setup(b){
 b.onResolve({filter:/(?:^|\/)ipc(?:\.ts)?$/},()=>({path:'ipc',namespace:'inert'}));b.onResolve({filter:/(?:^|\/)api(?:\.ts)?$/},()=>({path:'api',namespace:'inert'}));b.onLoad({filter:/.*/,namespace:'inert'},args=>({contents:args.path==='ipc'?'export async function invoke(){throw Error("no runtime IO")}export function on(){return()=>{}}':'export const fs={};',loader:'ts'}));
 b.onResolve({filter:/^(?:\.{1,2}\/|@\/)/},args=>{const full=args.path.startsWith('@/')?path.join(base,'src',args.path.slice(2)):path.resolve(args.resolveDir,args.path);const find=p=>[p,p+'.ts'].find(f=>fs.existsSync(f)&&fs.statSync(f).isFile());let file=find(full);if(!file&&side==='before'&&!path.relative(baseline,full).startsWith('..'))file=find(path.join(root,path.relative(baseline,full)));return file?{path:file}:undefined;});
 b.onLoad({filter:/monitor(?:CoreTiles|FrameTime|HudModel|Data)\.ts$/},args=>{let text=fs.readFileSync(args.path,'utf8');pins[side]??={};pins[side][path.basename(args.path)]=crypto.createHash('sha256').update(text).digest('hex');const counter=key=>'globalThis.__ownedArrayWork.'+side+'.'+key;
  if(args.path.endsWith('monitorCoreTiles.ts'))text=text.replaceAll('input[i]','(++'+counter('coreValidationReads')+', input[i])');
  if(args.path.endsWith('monitorFrameTime.ts')){text=text.replaceAll('packet.frameTimes.slice(-120)','(++'+counter('frameCopies')+', packet.frameTimes.slice(-120))');text=text.replaceAll('input[start+i]','(++'+counter('frameAdmissionReads')+', input[start+i])');}
  if(args.path.endsWith('monitorHudModel.ts'))text=text.replace('frameTimes: numbers(data.frameTimes, 120)','frameTimes: (++'+counter('frameCopies')+', numbers(data.frameTimes, 120))');
  return {contents:text,loader:'ts',resolveDir:path.dirname(args.path)};
 });}};const entry=['monitorData','monitorCoreTiles','monitorFrameTime','monitorHudModel'].map(name=>'export * from '+JSON.stringify(path.join(base,'src/bridge',name+'.ts'))+';').join('\n');const bundle=await build({stdin:{contents:entry,resolveDir:root,loader:'ts'},bundle:true,write:false,platform:'node',format:'esm',plugins:[plugin]});;return importMonitorBundle(bundle,'model-'+(++bundleId));}
const before=currentOnly?null:await load('before'),after=await load('after'),cases=[],operations={};const check=(name,fn)=>{fn();cases.push(name);};
const at=200000,now=200001,frames=Array.from({length:120},(_,i)=>8+i%4),cores=Array.from({length:128},(_,i)=>i%101);
const top={ts:at,hwDown:false,tdpW:30,tempC:70,cpuUsage:20,cpuUsageValid:true,cpuUsageTs:at,coreUsage:cores,coreLabels:cores.map((_,i)=>'CPU '+i),coreUsageTs:at,hasBattery:false,gpuSelectionPresent:false};
const fps={ts:at,fps:120,fps1:90,gpu:80,packagePower:30,game:'fixture',pid:2077,processCreated:'123456789',fpsSource:'hwinfo-presented',fpsObservedAt:at,fpsValidUntil:at+5000,fpsPollPeriodMs:0,frametime:frames.at(-1),frameTimeSource:'hwinfo-presented-avg',frameTimeTs:at,frameTimeValidUntil:at+5000,frameTimePollPeriodMs:0,frameTimes:frames,fps1Source:'hwinfo-presented-1percent-low',fps1ObservedAt:at,fps1ValidUntil:at+5000,fps1PollPeriodMs:1000};
const envelope=(patch={})=>({schema:1,available:true,session:1,generation:1,seq:1,relayEpoch:0,collectedAt:at,heartbeatAt:at,hwinfoOkAt:at,topActive:true,fpsActive:true,hwDown:false,top:JSON.stringify(top),fps:JSON.stringify(fps),...patch});
const hub=m=>m.createMonitorDataHub({now:()=>now,invoke:async()=>({ok:true}),readTextFile:async()=>{throw Error('no files')},setTimer:()=>1,clearTimer(){}});
check('uniform packet retains all 128 cores and all 120 genuine frame samples',()=>{const h=hub(after),view=h.admitDisplayPublication(envelope()),d=after.hudFromUniformSnapshot(view,now),bounded=after.boundedHudData(d);assert.equal(view.top.coreUsage.length,128);assert.equal(view.fps.frameTimes.length,120);assert.equal(d.frameTimes.length,120);assert.equal(bounded.frameTimes.length,120);assert.equal(d.coreUsage,view.top.coreUsage);assert.equal(bounded.coreUsage,d.coreUsage);assert.equal(d.frameTimes,view.fps.frameTimes);assert.equal(bounded.frameTimes,d.frameTimes);assert(Object.isFrozen(d.coreUsage));assert(Object.isFrozen(d.frameTimes));});
check('raw array control exercises the counters before measuring reuse',()=>{
 globalThis.__ownedArrayWork.after=blank();
 after.freezeCoreUsageValues(cores);
 after.presentedFrameTime(fps);
 after.presentedFrameTime(fps,true);
 const raw={...globalThis.__ownedArrayWork.after};
 assert.deepEqual(raw,{coreValidationReads:128,frameCopies:1,frameAdmissionReads:120});
 operations.raw=raw;
});
check('200 projections and HUD admissions remove repeated core validation and history copies',()=>{for(const [side,m]of Object.entries(currentOnly?{after}:{before,after})){const h=hub(m),view=h.admitDisplayPublication(envelope());globalThis.__ownedArrayWork[side]=blank();for(let i=0;i<200;++i){const d=m.hudFromUniformSnapshot(view,now+i),bounded=m.boundedHudData(d);assert.deepEqual(bounded.frameTimes,frames);assert.deepEqual(bounded.coreUsage,cores);}operations[side]={...globalThis.__ownedArrayWork[side]};}if(before)assert.equal(operations.before.coreValidationReads,51200);assert.equal(operations.after.coreValidationReads,0);if(before)assert.equal(operations.before.frameCopies,400);assert.equal(operations.after.frameCopies,0);assert.equal(operations.after.frameAdmissionReads,0);});
check('strict writes to admitted core/history arrays fail and cannot poison later cached packets',()=>{const h=hub(after),a=h.admitDisplayPublication(envelope()),d=after.hudFromUniformSnapshot(a,now);for(const array of [a.top.coreUsage,a.fps.frameTimes,d.coreUsage,d.frameTimes])assert.throws(()=>{array[0]=999;},TypeError);a.top.tdpW=999;a.fps.fps=999;const b=h.admitDisplayPublication(envelope({seq:2}));assert.equal(b.top.tdpW,30);assert.equal(b.fps.fps,120);assert.equal(b.top.coreUsage[0],0);assert.equal(b.fps.frameTimes[0],8);});
check('freezing at admission owns a copy and never tags or freezes mutable caller arrays',()=>{const input=[0,50,100,NaN,101,'50'],owned=after.freezeCoreUsageValues(input);assert.deepEqual(owned,[0,50,100,null,null,null]);assert.notEqual(owned,input);assert.equal(Object.isFrozen(input),false);input[0]=99;assert.equal(owned[0],0);assert.equal(after.coreUsageValues(owned),owned);const raw=[8,9,11],f=after.presentedFrameTime({...fps,frameTimes:raw},true);assert(f);assert.notEqual(f.frameTimes,raw);assert.equal(Object.isFrozen(raw),false);raw[0]=1000;assert.equal(f.frameTimes[0],8);});
check('external frozen arrays and frozen getters cannot forge the ownership marker',()=>{let value=50,reads=0;const input=[];Object.defineProperty(input,'0',{get(){++reads;return value;},enumerable:true,configurable:false});Object.freeze(input);const owned=after.freezeCoreUsageValues(input);assert.deepEqual(owned,[50]);value=999;assert.deepEqual(after.coreUsageValues(input),[null]);const beforeReads=reads;assert.equal(after.coreUsageValues(owned),owned);assert.equal(reads,beforeReads);const external=Object.freeze([50]);assert.notEqual(after.freezeCoreUsageValues(external),external);const raw=[];value=11;Object.defineProperty(raw,'0',{get(){return value;},enumerable:true,configurable:false});Object.freeze(raw);const frame=after.presentedFrameTime({...fps,frameTimes:raw},true);assert(frame);value=999;assert.deepEqual(frame.frameTimes,[11]);assert.deepEqual(after.boundedFrameTimeValues(frame.frameTimes),[11]);assert.deepEqual(after.presentedFrameTime({...fps,frameTimes:raw}).frameTimes,[]);});
check('cached tiles cannot be modified; externally frozen getters are read again',()=>{const owned=after.freezeCoreUsageValues([0,50,100]),first=after.coreTileUsage(owned);assert.equal(after.coreTileUsage(owned),first);assert(Object.isFrozen(first));assert.throws(()=>{first[0]=99;},TypeError);assert.deepEqual(after.coreTileUsage(owned),[0,50,100]);const stale=after.coreTileUsage(owned,true);assert(Object.isFrozen(stale));assert.deepEqual(stale,[null,null,null]);let value=20;const input=[];Object.defineProperty(input,'0',{get(){return value;},enumerable:true});Object.freeze(input);if(before)assert.deepEqual(before.coreTileUsage(input),[20]);assert.deepEqual(after.coreTileUsage(input),[20]);value=80;if(before)assert.deepEqual(before.coreTileUsage(input),[20],'baseline reproduces frozen-getter stale cache');assert.deepEqual(after.coreTileUsage(input),[80]);});
check('poll period endpoints and legacy shorter deadlines remain bounded',()=>{
 for(const [period,ms] of [[0,5000],[1,5000],[2500,5000],[2500,5500],[60000,6000]]){
  const packet={...fps,frameTimePollPeriodMs:period,frameTimeValidUntil:at+ms};
  assert.equal(after.presentedFrameTime(packet).frameTimeValidUntil,at+ms);
  assert.equal(after.presentedFrameTime({...packet,frameTimeValidUntil:at+ms+1}),null);
 }
});
check('trusted histories still require source, PID, time proof and latest point agreement',()=>{const v=hub(after).admitDisplayPublication(envelope()),packet=v.fps;for(const patch of [{pid:0},{frameTimeSource:'wrong'},{frameTimeTs:0},{frameTimeValidUntil:at+9000},{frameTimePollPeriodMs:-1},{frameTimePollPeriodMs:1.5},{frameTimePollPeriodMs:60001},{fps:0}])assert.equal(after.presentedFrameTime({...packet,...patch}),null);assert.deepEqual(after.presentedFrameTime({...packet,frametime:12}).frameTimes,[]);const aged=after.hudFromUniformSnapshot(v,206001);assert.deepEqual(aged.frameTimes,[]);assert.deepEqual(aged.coreUsage,[]);assert.equal(aged.values.fps??null,null);});
check('new raw frame history is admitted independently; no old-game samples are mixed',()=>{const h=hub(after),a=h.admitDisplayPublication(envelope()),next=[14,15,16],packet={...fps,pid:2078,processCreated:'123456790',frametime:16,frameTimes:next},b=h.admitDisplayPublication(envelope({seq:2,fps:JSON.stringify(packet)}));assert.notEqual(b.fps.frameTimes,a.fps.frameTimes);assert.deepEqual(b.fps.frameTimes,next);assert.notEqual(after.hudFromUniformSnapshot(a,now).fpsTarget,after.hudFromUniformSnapshot(b,now).fpsTarget);});
let seed=0x161016;const random=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return seed>>>0;};const values=[null,undefined,0,8,9,11,10001,Infinity,NaN,-1,'8',false];
if(currentOnly){
 const valid=v=>typeof v==='number'&&Number.isFinite(v);
 const presented=(arr,last)=>{
  const tail=arr.slice(-120).map(v=>valid(v)&&v>0&&v<=10000?v:null);
  return tail.length&&tail.at(-1)===last?tail:[];
 };
 const hud=arr=>arr.slice(0,120).map(v=>valid(v)&&v>=0?v:null);
 check('1000 raw histories preserve HUD holes and admit only matching frame tails',()=>{
  for(let i=0;i<1000;i++){
   const raw=Array.from({length:random()%240},()=>values[random()%values.length]);
   if(i%4===0&&raw.length)delete raw[random()%raw.length];
   const saved=raw.slice();
   for(let attempt=0;attempt<2;attempt++){
    assert.deepEqual(after.presentedFrameTime({...fps,frameTimes:raw}).frameTimes,presented(raw,fps.frametime));
    assert.deepEqual(after.boundedHudData({...after.makeHudFixture(),frameTimes:raw}).frameTimes,hud(raw));
    if(!attempt){assert.deepEqual(raw,saved);if(raw.length)raw[0]=8;}
   }
  }
 });
 check('1000 JSON publications preserve source identity and bounded core and frame values',()=>{
  const h=hub(after);
  for(let n=0;n<1000;n++){
   const c=Array.from({length:random()%200},()=>values[random()%values.length]);
   const times=Array.from({length:random()%200},()=>values[random()%values.length]);
   const last=n%3?11:0;
   const v=h.admitDisplayPublication(envelope({seq:n+1,top:JSON.stringify({...top,coreUsage:c}),fps:JSON.stringify({...fps,frameTimes:times,frametime:last})}));
   assert.equal(v.seq,n+1);
   const d=after.hudFromUniformSnapshot(v,now);
   assert.deepEqual(v.top.coreUsage,c.slice(0,128).map(x=>valid(x)&&x>=0&&x<=100?x:null));
   assert.deepEqual(d.coreUsage,v.top.coreUsage);
   assert.deepEqual(v.fps.frameTimes??[],presented(times,last));
   assert.deepEqual(d.frameTimes,presented(times,last));
  }
 });
}else{
check('1000 mutable/sparse raw histories keep legacy presented and HUD normalization semantics',()=>{for(let n=0;n<1000;++n){const list=Array.from({length:random()%240},()=>values[random()%values.length]);if(n%4===0&&list.length)delete list[random()%list.length];const packet={...fps,frameTimes:list},saved=list.slice();assert.deepEqual(after.presentedFrameTime(packet),before.presentedFrameTime(packet));const d={...after.makeHudFixture(),frameTimes:list,coreUsage:list.slice(0,128)};assert.deepEqual(after.boundedHudData(d),before.boundedHudData(d));assert.deepEqual(list,saved);if(list.length){const old=after.presentedFrameTime(packet);list[0]=8;assert.deepEqual(after.presentedFrameTime(packet),before.presentedFrameTime(packet));void old;}}});
check('1000 JSON publications preserve complete before/current parsed values and HUD output',()=>{const a=hub(before),b=hub(after);for(let n=0;n<1000;++n){const c=Array.from({length:random()%200},()=>values[random()%values.length]),times=Array.from({length:random()%200},()=>values[random()%values.length]),t={...top,coreUsage:c},f={...fps,frameTimes:times,frametime:n%3?11:0};const packet=envelope({seq:n+1,top:JSON.stringify(t),fps:JSON.stringify(f)}),old=a.admitDisplayPublication(packet),next=b.admitDisplayPublication(packet);assert.deepEqual(next,old);assert.deepEqual(after.hudFromUniformSnapshot(next,now),before.hudFromUniformSnapshot(old,now));}});
}
check('plain external HUD frame arrays retain first-120/nonnegative rules; no stronger source proof is invented',()=>{const raw=[0,-1,10001,null,NaN,Infinity,...Array(150).fill(8)],d={...after.makeHudFixture(),frameTimes:raw};const expected=before?before.boundedHudData(d):{...after.boundedHudData(d),frameTimes:raw.slice(0,120).map(v=>Number.isFinite(v)&&v>=0?v:null)};assert.deepEqual(after.boundedHudData(d),expected);assert.equal(expected.frameTimes.length,120);assert.equal(expected.frameTimes[0],0);assert.equal(expected.frameTimes[2],10001);});
check('core normalization bound stays 128 and core tiles stay 16',()=>{const c=after.freezeCoreUsageValues(Array(300).fill(42));assert.equal(c.length,128);assert.equal(after.coreTileUsage(c).length,16);assert.equal(after.coreTileUsage(c,true).every(x=>x===null),true);});
for(const [name,hash]of Object.entries(pins.after))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'src/bridge',name))).digest('hex'),hash,'source changed during array test');
const result={ok:true,currentOnly,cases:cases.length,checks:cases,operations,sourcePins:pins,scope:currentOnly?'Current model with independent array value checks, no historical comparison.':'Actual frozen pre-change/current TS modules and uniform hub; deterministic helper read/copy counts only. Not all CPU instructions, CPU percentage, collector, native app or game acceptance.'};if(task)fs.writeFileSync(path.join(task,'OWNED-ARRAY-RESULT.json'),monitorReportJson(result),{flag:'wx'});console.log(JSON.stringify({...result,checks:undefined},null,2));

});
