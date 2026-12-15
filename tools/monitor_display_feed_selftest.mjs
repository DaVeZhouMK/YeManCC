// Deterministic production display-gate and resolution policy checks, no IPC.
import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {displayOwnerDirectory} from './boot_modes_fixture/harness.mjs';
const root = process.cwd();
const requestedOut = process.env.YMCC_DISPLAY_FEED_OUT;
const out = requestedOut ? displayOwnerDirectory(requestedOut) : null;
if (out) {
  fs.mkdirSync(out, { recursive: true });
  displayOwnerDirectory(out);
}
const {build}=createRequire(path.join(root,'package.json'))('esbuild');
const result=await build({stdin:{resolveDir:root,loader:'ts',contents:`export * from './src/bridge/monitorDisplayFeed.ts';export * from './src/bridge/monitorLayout.ts';`},bundle:true,platform:'node',format:'esm',write:false});
const program = result.outputFiles[0].text;
let moduleUrl = 'data:text/javascript;base64,' + Buffer.from(program, 'utf8').toString('base64');
if (out) {
  const target = path.join(out, 'display-feed-under-test.mjs');
  fs.writeFileSync(target, program, { flag: 'wx' });
  moduleUrl = pathToFileURL(target).href;
}
const m = await import(moduleUrl);
const cases=[],check=(name,fn)=>{fn();cases.push(name)};
check('Same-poll Low recovery reaches a late display without rebroadcasting to the original',()=>{
  const frame=fps1=>({source:'files',seq:0,fps:{fps:180,fps1,fpsSource:'hwinfo-lossless-displayed',fpsObservedAt:5000}});
  let now=0, timer=null;
  const original=[],late=[];
  const feed=m.createLatestDisplayFeed(frame(83),{now:()=>now,key:m.monitorSnapshotDisplayKey,
    setTimer:fn=>timer=fn,clearTimer:()=>{timer=null}});
  feed.subscribe(v=>original.push(v.fps.fps1));
  feed.push(frame(74));
  feed.subscribe(v=>late.push(v.fps.fps1));
  assert.deepEqual(late,[74]);
  feed.push(frame(83));
  now=1000;
  timer?.();
  assert.deepEqual(late,[74,83]);
  assert.deepEqual(original,[83]);
  assert.equal(feed.pending(),false);
  feed.dispose();
});
function harness(){let now=0,id=0;const timers=new Map(),events=[];const feed=m.createLatestDisplayFeed(-1,{now:()=>now,key:String,unavailable:v=>v<0,setTimer:(fn,ms)=>{timers.set(++id,{fn,at:now+ms});return id},clearTimer:id=>timers.delete(id)});return{feed,timers,events,sub:()=>feed.subscribe(v=>events.push({at:now,v})),advance(ms){const end=now+ms;while(timers.size){const t=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];if(t[1].at>end)break;now=t[1].at;timers.delete(t[0]);t[1].fn()}now=end}};}
check('No-subscriber updates allocate no timer, store latest only',()=>{const h=harness();for(let i=0;i<10000;i++)h.feed.push(i);assert.equal(h.timers.size,0);h.sub();assert.equal(h.events.at(-1).v,9999)});
for(const down of [-1,-2])check('A late recovery replay clears immediately on outage '+down,()=>{
  const h=harness();h.sub();h.feed.push(60);
  h.advance(100);h.feed.push(-1);
  h.advance(100);h.feed.push(84);
  const late=[];h.feed.subscribe(v=>late.push(v));
  h.advance(100);h.feed.push(down);
  assert.deepEqual(late,[84,down]);
  assert.deepEqual(h.events.map(e=>e.v),[-1,60,-1]);
  h.feed.push(90);h.advance(700);
  assert.deepEqual(late,[84,down,90]);
  assert.equal(h.timers.size,0);
});
check('A display reopened during an outage receives only the current registration replay',()=>{
  const h=harness();h.sub();h.feed.push(60);h.feed.push(-1);h.feed.push(84);
  const seen=[],listener=v=>seen.push(v);
  let off;
  h.feed.subscribe(v=>{if(v===-1){off();off=h.feed.subscribe(listener)}});
  off=h.feed.subscribe(listener);
  h.feed.push(-1);
  assert.deepEqual(seen,[84,-1]);
  assert.equal(h.timers.size,0);
  h.feed.push(90);h.advance(1000);
  assert.deepEqual(seen,[84,-1,90]);
});
check('An overdue outage correction cannot delay the first recovered frame',()=>{
  let now=0,timer;
  const seen=[];
  const feed=m.createLatestDisplayFeed(60,{now:()=>now,key:String,unavailable:v=>v<0,
    setTimer:fn=>timer=fn,clearTimer:()=>{timer=null}});
  feed.subscribe(v=>seen.push(v));
  feed.push(-1);feed.push(84);
  const late=[];
  feed.subscribe(v=>late.push(v));
  const overdue=timer;
  now=1001;
  feed.push(-1);
  feed.push(90);
  overdue();
  assert.deepEqual(seen,[60,-1,90]);
  assert.deepEqual(late,[84,-1,90]);
  assert.equal(feed.pending(),false);
});
check('Closing the only late display cancels its pending correction',()=>{
  const h=harness();h.sub();h.feed.push(83);h.feed.push(74);
  const off=h.sub();h.feed.push(83);
  assert.equal(h.timers.size,1);
  off();
  assert.equal(h.timers.size,0);
});
check('A newer sample replaces the correction for every display on the existing timer',()=>{
  const h=harness();h.sub();h.feed.push(83);h.feed.push(74);
  const late=[];h.feed.subscribe(v=>late.push(v));h.feed.push(83);h.feed.push(92);
  assert.equal(h.timers.size,1);
  h.advance(1000);
  assert.deepEqual(h.events.map(e=>e.v),[-1,83,92]);
  assert.deepEqual(late,[74,92]);
  assert.equal(h.timers.size,0);
});
check('Replacing a display during correction never delivers to its old registration',()=>{
  const h=harness();h.sub();h.feed.push(83);h.feed.push(74);
  const late=[],listener=v=>late.push(v);
  let off;
  h.feed.subscribe(v=>{if(v===83){off();off=h.feed.subscribe(listener)}});
  off=h.feed.subscribe(listener);
  h.feed.push(83);h.advance(1000);
  assert.deepEqual(late,[74,83]);
  assert.equal(h.timers.size,0);
});
check('Idle monitor feed defers freshness to the first subscriber and admits the first fresh frame immediately',()=>{
  let now=0, freshnessChecks=0;
  const seen=[];
  const feed=m.createLatestDisplayFeed({id:0,expires:0},{now:()=>now,key:frame=>String(frame.id),
    unavailable:frame=>{++freshnessChecks;return frame.expires<=now},
    setTimer:()=>1,clearTimer:()=>{}});
  for(let id=1;id<=10000;id++)feed.push({id,expires:150});
  feed.advance();
  assert.equal(freshnessChecks,0,'no subscriber needs a freshness check');
  now=200;
  const off=feed.subscribe(frame=>seen.push(frame.id));
  assert.deepEqual(seen,[10000]);
  assert.equal(freshnessChecks,1);
  feed.push({id:10001,expires:1000});
  assert.deepEqual(seen,[10000,10001],'expired replay must not spend the new frame budget');
  assert.equal(freshnessChecks,2);
  assert.equal(feed.pending(),false);
  off();
  feed.push({id:10002,expires:230});
  assert.equal(freshnessChecks,2);
  now=250;
  const release=feed.subscribe(frame=>seen.push(frame.id));
  feed.push({id:10003,expires:1300});
  assert.deepEqual(seen,[10000,10001,10002,10003]);
  assert.equal(freshnessChecks,4);
  assert.equal(feed.pending(),false);
  release();
});
check('Initial unavailable cache does not delay first real sample',()=>{const h=harness();h.sub();h.feed.push(1);assert.deepEqual(h.events.map(e=>e.v),[-1,1]);assert.equal(h.timers.size,0)});
check('10000 duplicates cause no pending timer or extra display',()=>{const h=harness();h.sub();h.feed.push(1);for(let i=0;i<10000;i++)h.feed.push(1);h.advance(5000);assert.equal(h.events.length,2);assert.equal(h.timers.size,0)});
check('Burst keeps one timer/one value, flushes latest at 1000ms without catch-up',()=>{const h=harness();h.sub();h.feed.push(1);for(let i=2;i<=10000;i++)h.feed.push(i);assert.equal(h.timers.size,1);h.advance(999);assert.equal(h.events.length,2);h.advance(1);assert.deepEqual(h.events.at(-1),{at:1000,v:10000});h.advance(10000);assert.equal(h.events.length,3);assert.equal(h.timers.size,0)});
check('An early browser timer cannot spend the next sample budget prematurely',()=>{const h=harness();h.sub();h.feed.push(1);h.feed.push(2);h.advance(999);const [id,t]=[...h.timers][0];h.timers.delete(id);t.fn();assert.equal(h.events.at(-1).v,1);assert.equal(h.timers.size,1);h.advance(1);assert.deepEqual(h.events.at(-1),{at:1000,v:2})});
check('Continuous 100Hz input cannot publish ordinary samples faster than 1Hz',()=>{const h=harness();h.sub();for(let i=0;i<500;i++){h.feed.push(i);h.advance(10)}h.advance(1000);const normal=h.events.filter(e=>e.v>=0);for(let i=1;i<normal.length;i++)assert(normal[i].at-normal[i-1].at>=1000);assert(normal.length<=6)});
check('Health-down invalidates immediately, cannot reset recovery sample-rate budget',()=>{const h=harness();h.sub();h.feed.push(1);h.advance(100);h.feed.push(2);h.feed.push(-1);assert.equal(h.events.at(-1).at,100);assert.equal(h.timers.size,0);h.feed.push(3);h.advance(899);assert.equal(h.events.at(-1).v,-1);h.advance(1);assert.deepEqual(h.events.at(-1),{at:1000,v:3})});
check('Late display receives latest cache, no extra broadcast to existing display',()=>{const h=harness();h.sub();h.feed.push(1);h.feed.push(2);const other=[];const off=h.feed.subscribe(v=>other.push(v));assert.deepEqual(other,[2]);assert.equal(h.events.at(-1).v,1);off();h.advance(1000);assert.equal(h.events.at(-1).v,2)});
check('Last unsubscribe cancels pending timer; inactive owner never wakes',()=>{const h=harness();const off=h.sub();h.feed.push(1);h.feed.push(2);off();off();assert.equal(h.timers.size,0);h.advance(5000);assert.equal(h.events.length,2)});
check('Dispose stops future values/subscriptions and removes timer',()=>{const h=harness();h.sub();h.feed.push(1);h.feed.push(2);h.feed.dispose();h.feed.push(3);h.sub();h.advance(5000);assert.equal(h.events.length,2);assert.equal(h.timers.size,0)});
check('Bad display listener cannot break other consumers',()=>{const h=harness();h.feed.subscribe(()=>{throw Error('bad')});h.sub();h.feed.push(1);assert.equal(h.events.at(-1).v,1)});
check('900px baseline is monitor-only; all other YMCC routes retain 580px',()=>{assert.equal(m.ymccDesignWidth('/rtss'),900);for(const route of ['/steam','/fan','/','/monitor/hud-preview'])assert.equal(m.ymccDesignWidth(route),580)});
for(const [w,h,s] of [[1920,1080,1.8],[1280,720,1.2]])check(w+'×'+h+': original height zoom, no compression, 755px logical content',()=>{const l=m.monitorScreenLayout(w,h);assert.equal(l.widthCompressed,false);assert.equal(l.contentWidth,755);assert(Math.abs(l.scale-s)<1e-8)});
check('DPR2 reference remains uncompressed at supported physical resolutions',()=>{for(const [w,h] of [[1920,1080],[1280,720]])assert.equal(m.monitorScreenLayout(w/2,h/2).widthCompressed,false)});
check('Feed key covers session/sequence/health and per-field freshness, not costly JSON snapshots',()=>{const s={session:1,generation:1,seq:1,source:'snapshot',top:{ts:10,hwDown:false},fps:{ts:11},hwDown:false,topActive:true,fpsActive:true};assert.equal(m.monitorSnapshotDisplayKey(s),m.monitorSnapshotDisplayKey({...s}));for(const p of [{seq:2},{session:2},{hwDown:true},{top:{ts:12}},{fps:{ts:12}}])assert.notEqual(m.monitorSnapshotDisplayKey(s),m.monitorSnapshotDisplayKey({...s,...p}))});
const report={suite:'Bounded 1Hz display feed / YMCC width policy',passed:cases.length,cases,scope:'Deterministic production TS logic, virtual monotonic clock, no hardware/runtime'};
const reportJson = JSON.stringify(report, null, 2);
if (out) fs.writeFileSync(path.join(out, 'DISPLAY-FEED-SELFTEST.json'), reportJson, { flag: 'wx' });
console.log(reportJson);
