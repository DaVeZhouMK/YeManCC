import {sleepLabels,latestPercent,monitorPercent,pairs} from '../src/bridge/sleepBattery.ts';
import assert from 'node:assert/strict';
import {recentSleepLimit,sleepPageSize,recentSleepPoints,outcomePoints,sleepSessions as readSessions} from '../src/bridge/sleepBattery.ts';
const start={at:1000000,tick:100000,cycle:1,pct:80,kind:1,dc:true,run:'first'};
const end={...start,at:1600000,tick:700000,pct:76,kind:2};
// Win5 20261214-222514 monitor receipt; charging power was unavailable.
const win5={hasBattery:true,batteryStatusTs:1797258314391,batteryPercent:79,ac:1,batteryPowerValid:false};
const now=win5.batteryStatusTs+100;
assert.equal(monitorPercent(win5,now),79);
assert.equal(monitorPercent({...win5,batteryPercent:0},now),0);
for(const change of [{hasBattery:false},{batteryStatusTs:0},{batteryStatusTs:now+1},
 {batteryStatusTs:now-6000},{batteryPercent:255},{batteryPercent:-1}]){
 assert.equal(monitorPercent({...win5,...change},now),-1);
}
assert.equal(latestPercent([]),-1);
assert.equal(latestPercent([start,{...end,pct:-1}]),80);
assert.equal(latestPercent([{...start,pct:-1}]),-1);
assert.equal(latestPercent([{...start,pct:79,dc:false,kind:0}]),79);
assert.deepEqual(pairs([{...start,dc:false},{...end,dc:false}]),[]);
assert.deepEqual(pairs([start,end]),[{ms:600000,loss:4,start:start.at,end:end.at}]);
for(const data of [[start],[end],[end,start],[start,start,end],[start,end,end],
 [start,{...start,kind:0},end],[{...start,pct:-1},end],[{...start,dc:false},end],
 ...[{cycle:2},{run:'second'},{dc:false},{pct:81},{pct:-1},{tick:1},{at:1}].map(diff=>[start,{...end,...diff}])]){
 assert.deepEqual(pairs(data),[]);
}
assert.equal(pairs([start,end,{...start,run:'second'},{...end,run:'second'}]).length,2);
const sixCycles=Array.from({length:6},(_,i)=>[start,end].map(p=>({
 ...p,cycle:i+1,at:p.at+i*800000,tick:p.tick+i*800000
}))).flat();
const kept=recentSleepPoints([...sixCycles,{...start,cycle:7,at:7000000}]);
assert.deepEqual(kept.map(p=>p.cycle),[1,1,2,2,3,3,4,4,5,5,6,6,7]);
assert.equal(sleepPageSize,5);
assert.equal(recentSleepLimit,30);
const many=Array.from({length:34},(_,i)=>[start,end].map(p=>({...p,cycle:i+1,at:p.at+i*800000,tick:p.tick+i*800000}))).flat();
const window30=recentSleepPoints(many);
assert.deepEqual(window30.map(p=>p.cycle),many.slice(8).map(p=>p.cycle));
assert.deepEqual(readSessions(window30).reverse().slice(0,sleepPageSize).map(r=>r.points[0].cycle),[34,33,32,31,30]);
assert.deepEqual(recentSleepPoints(JSON.parse(JSON.stringify(window30))),window30);
assert.deepEqual(recentSleepPoints(kept),kept);
assert.equal(readSessions([start,{...end,pct:80}])[0].loss,0);
for(const diff of [{dc:false},{pct:-1},{pct:81}]){
 const session=readSessions([start,{...end,...diff}])[0];
 assert.equal(session.ms,600000);
 assert.equal(session.loss,null);
}
assert.equal(readSessions(recentSleepPoints([start,{...end,run:'other'}]))[0].status,'记录不完整');
const outcome=(status,at,span=0,ms=0)=>outcomePoints([{status,at,end:at+span,ms}],'first');
const normal=readSessions(outcome('entered',1000,5400000,5400000))[0];
assert.deepEqual([normal.status,normal.ms],['正常睡眠',5400000]);
const wake=readSessions([...outcome('entered',1000,180000,180000),...outcome('unexpected',182000)]);
assert.deepEqual(wake.map(r=>[r.status,r.ms]),[['异常睡眠',180000]]);
for(const status of ['failed','timeout','rejected']){
 const r=readSessions(outcome(status,200000))[0];
 assert.deepEqual([r.status,r.loss,r.ms],['入睡失败',null,null]);
}
const short={...end,at:start.at+43000,tick:start.tick+43000};
assert.equal(readSessions([start,short])[0].ms,43000);
const actual=outcome('entered',start.at,43567,43512);
assert.deepEqual(readSessions([start,short,...actual,...actual]).map(r=>r.ms),[43512]);
assert.equal(readSessions([start,short,...outcome('failed',start.at,43000)])[0].loss,null);
assert.deepEqual(readSessions([...actual,...outcome('failed',start.at+43567)]).map(r=>[r.status,r.ms]),[['异常睡眠',43512]]);
assert.equal(readSessions([...outcome('failed',start.at,43000),...outcome('failed',start.at+43000)]).length,1);
assert.equal(readSessions(recentSleepPoints([...sixCycles,...outcome('rejected',9000000)])).length,7);
// Win5 09:04:51 suspend receipt + later 507 accounting. Only this cycle had a valve target.
const game={name:'Cyberpunk2077.exe',title:'Cyberpunk 2077',path:'D:/GAME/Cyberpunk 2077/bin/x64/Cyberpunk2077.exe'};
const history=recentSleepPoints([start,end,
 {...start,cycle:2,at:1797296691388,game},
 {...end,cycle:2,at:1797297028773,tick:start.tick+337385},
 ...outcome('entered',1797296691347,337126,336000)]);
const restored=readSessions(JSON.parse(JSON.stringify(history)));
assert.equal(restored.length,2);
assert.equal(restored[0].game,undefined);
assert.deepEqual(restored[1].game,game);
assert.equal(restored[1].ms,336000);
import {sleepLossLabel} from '../src/bridge/sleepBattery.ts';
// Win5 2026-12-16, same completed Windows sleep segment, including late delivery.
const counters={PowerStateAc:false,SleepFullEnergyCapacityAtStart:69180,SleepFullEnergyCapacityAtEnd:69180,
 SleepEnergyCapacityAtStart:40817,SleepEnergyCapacityAtEnd:38401,EnergyDrain:4304};
function lossText(change,points=[]){
 const energy={...counters,...change};
 const facts=outcomePoints([{at:start.at,end:end.at,ms:590000,status:'entered',energy}],'first');
 const rows=readSessions(JSON.parse(JSON.stringify(recentSleepPoints([...points,...facts]))));
 assert.equal(rows.length,1);
 return sleepLossLabel(rows[0]);
}
// ROG Xbox 2025: the second segment's screen-off phase accounts for the gap.
const rogPower={PowerStateAc:false,SleepFullEnergyCapacityAtStart:72854,SleepFullEnergyCapacityAtEnd:72854};
const rogFirst={status:'entered',at:1797534396462,end:1797538065073,ms:3667477,continuing:true,
 energy:{...rogPower,SleepEnergyCapacityAtStart:58187,SleepEnergyCapacityAtEnd:57914}};
const rogLast={status:'entered',at:1797538065073,end:1797558330011,ms:20254913,
 energy:{...rogPower,SleepEnergyCapacityAtStart:57641,SleepEnergyCapacityAtEnd:56532,
 ScreenOffEnergyCapacityAtStart:57914,ScreenOffEnergyCapacityAtEnd:57641,
 ScreenOffFullEnergyCapacityAtStart:72854,ScreenOffFullEnergyCapacityAtEnd:72854}};
// Intel G3 2026-11-24: 507/55 -> 506/55 -> 507/20. Do not
// include the 152 ms gap, nor join a different boot/segment or writer.
{
 const a={status:'entered',at:1795525475372,end:1795530241890,ms:4766428,continuing:true,nextSegment:'31:11'};
 const b={status:'entered',at:1795530242042,end:1795559043080,ms:28795994,handoffSegment:'31:11'};
 const replay=(change={},run='g3')=>readSessions(JSON.parse(JSON.stringify(recentSleepPoints([
  ...outcomePoints([a],'g3'),...outcomePoints([{...b,...change}],run)
 ]))));
 const joined=replay();
 assert.equal(joined.length,1);
 assert.equal(joined[0].ms,a.ms+b.ms);
 assert.equal(joined[0].status,'正常睡眠');
 assert.equal(replay({handoffSegment:undefined}).length,2);
 assert.equal(replay({handoffSegment:'32:11',at:a.end+1}).length,2);
 assert.equal(replay({handoffSegment:'31:12'}).length,2);
 assert.equal(replay({at:a.end+201}).length,2);
 assert.equal(replay({at:a.end-101}).length,2);
 assert.equal(replay({},'other').length,2);
}
function rogSleep(change={}){
 const records=outcomePoints([rogFirst,{...rogLast,energy:{...rogLast.energy,...change}}],'rog');
 const rows=readSessions(JSON.parse(JSON.stringify(recentSleepPoints(records))));
 assert.equal(rows.length,1);
 return sleepLossLabel(rows[0]);
}
assert.equal(rogSleep(),'1.9%');
assert.equal(rogSleep({ScreenOffEnergyCapacityAtStart:57913}),'—');
assert.equal(rogSleep({ScreenOffFullEnergyCapacityAtEnd:72853}),'—');
assert.equal(rogSleep({PowerStateAc:true}),'切换供电');
assert.equal(lossText({}),'3.5%');
assert.equal(lossText({},[start,end]),'3.5%');
assert.equal(lossText({SleepEnergyCapacityAtStart:42200,SleepEnergyCapacityAtEnd:41509}),'1.0%');
assert.equal(lossText({SleepEnergyCapacityAtEnd:40816}),'<0.1%');
assert.equal(lossText({PowerStateAc:true},[start,end]),'插电');
assert.equal(lossText({SleepEnergyCapacityAtEnd:40817,EnergyDrain:0}),'0.0%');
assert.equal(lossText({SleepEnergyCapacityAtEnd:undefined},[start,end]),'4.0%');
for(const change of [{SleepEnergyCapacityAtEnd:40817},{SleepFullEnergyCapacityAtStart:65294},
 {SleepEnergyCapacityAtEnd:51000},{SleepEnergyCapacityAtEnd:0},{SleepEnergyCapacityAtStart:4294967295}]){
 assert.equal(lossText(change,[start,end]),'—');
}
// Win5 2026-12-18, 00:36:47. Reason 28 continued on DC after a short AC segment.
const acSegment={at:1797525407587,end:1797525408574,ms:935,status:'entered',continuing:true,energy:{PowerStateAc:true}};
const dcSegment={at:1797525408576,end:1797527351184,ms:1937593,status:'entered',energy:{
 PowerStateAc:false,SleepEnergyCapacityAtStart:50248,SleepEnergyCapacityAtEnd:50248,
 SleepFullEnergyCapacityAtStart:66115,SleepFullEnergyCapacityAtEnd:66115,EnergyDrain:0}};
const pieces=outcomePoints([dcSegment,acSegment],'night');
const merged=readSessions(recentSleepPoints(pieces));
assert.equal(merged.length,1);
assert.equal(merged[0].ms,1938528);
assert.equal(sleepLossLabel(merged[0]),'切换供电');
assert.equal(merged[0].loss,null);
assert.equal(readSessions(outcomePoints([acSegment],'night'))[0].status,'记录不完整');
assert.equal(readSessions(outcomePoints([{...acSegment,continuing:false},dcSegment],'night')).length,2);
assert.equal(readSessions(outcomePoints([acSegment,{...dcSegment,at:dcSegment.at+200}],'night')).length,2);
assert.equal(readSessions([pieces[0],{...pieces[1],run:'older'}]).length,2);
const cached=recentSleepPoints([...sixCycles,...pieces]);
assert.equal(readSessions(cached).length,7);
assert.deepEqual(recentSleepPoints(JSON.parse(JSON.stringify(cached))),cached);
const firstDc={...acSegment,energy:{...counters,SleepEnergyCapacityAtStart:42000,SleepEnergyCapacityAtEnd:40817}};
const finalDc={...dcSegment,energy:counters};
assert.equal(sleepLossLabel(readSessions(outcomePoints([firstDc,finalDc],'night'))[0]),'5.2%');
assert.equal(readSessions(outcomePoints([firstDc,dcSegment],'night'))[0].loss,null);
// Win5 2026-12-16 12:23. Two automatic Ready deliveries preceded one negative 507.
const attempts=[
 {...start,cycle:4,at:1797394994788,tick:87754468,game},
 {...end,cycle:4,at:1797394999810,tick:87759484},
 {...start,cycle:5,at:1797395007922,tick:87767593},
 {...end,cycle:5,at:1797395012939,tick:87772625},
];
const denied=outcome('failed',1797394994738,110812);
const corrected=readSessions([...attempts,...denied]);
assert.deepEqual(corrected.map(r=>[r.status,r.ms,r.loss]),[['入睡失败',null,null]]);
assert.deepEqual(corrected[0].game,game);
assert.deepEqual(readSessions(attempts).map(r=>r.status),['时长估算','时长估算']);
const success=outcome('entered',1797394994738,110812,92000);
assert.deepEqual(readSessions([...success,...attempts]).map(r=>[r.ms,r.loss]),[[92000,null]]);
const independent=attempts.slice(0,2).map(p=>({...p,run:'other'}));
assert.equal(readSessions([...independent,...denied]).length,2);
const adjacent=attempts.slice(0,2).map(p=>({...p,at:p.at+110762}));
assert.equal(readSessions([...adjacent,...denied]).length,2);
const correctedCache=recentSleepPoints([...sixCycles,...attempts.map(p=>({...p,cycle:p.cycle+10})),...denied]);
assert.deepEqual(readSessions(correctedCache).map(r=>r.ms),[600000,600000,600000,600000,600000,600000,null]);
assert.deepEqual(recentSleepPoints(JSON.parse(JSON.stringify(correctedCache))),correctedCache);
// A legacy row must not silently acquire a modern retry verdict.
assert.equal(sleepLabels(readSessions([start,end])[0]).strategy,'未记录');
for(const [retry,label] of [['entry-failure','入睡失败重睡'],['sleep-timeout','入睡超时重睡'],['unexpected-wake','异常唤醒重睡'],['none','未触发']]){
 const row=readSessions(outcomePoints([{at:start.at,end:end.at,ms:500000,status:'entered',retry}],start.run))[0];
 assert.equal(sleepLabels(row).mode,'S0 睡眠');
 assert.equal(sleepLabels(row).strategy,label);
}
for(const classic of [3,4]){
 const row=readSessions([{...start,classic,ac:true,dc:false,retry:'none'},{...end,dc:false}])[0];
 assert.equal(sleepLabels(row).mode,classic===3?'S3 睡眠':'S4 休眠');
 assert.equal(sleepLossLabel(row),'插电');
 assert.equal(row.loss,null);
}
{
 for(let pct=5;pct<=50;pct++){
  const p={...start,ac:false,classic:3,classicBudgetPreset:pct,
   classicBudgetStamp:String(116444736000000000n+BigInt(pct)),classicBudgetExecution:'no-verified-threshold-wake'}
  const classic=change=>sleepStatus(readSessions([{...p,...change},{...end,ac:false}])[0])
  const measured=classic({})
  assert.equal(measured.classicBudget,pct)
  assert.equal(measured.classicPack,null)
  const units={preEntryMWh:64725,preEntryFullMWh:72324,preEntryAgeUs:5000000}
  const observed=classic(units)
  assert.deepEqual(observed.classicPack,{before:64725,full:72324,ageUs:5000000,cutoff:64725-Math.ceil(72324*pct/100)})
  assert.equal(observed.budget,null)
  for(const bad of [{preEntryAgeUs:5000001},{preEntryMWh:72325},{preEntryAgeUs:-1},{preEntryMWh:0},
   {preEntryFullMWh:'72324'},{preEntryMWh:11.25},{preEntryFullMWh:undefined},{classic:4},{dc:false}])
   assert.equal(classic({...units,...bad}).classicPack,null)
  assert.equal(measured.budget,null)
  assert.equal(measured.cutoffPercent,null)
  assert.equal(measured.timeline.firstUs,null)
  for(const bad of [{classic:4},{classic:undefined},{ac:true},{ac:undefined},{dc:false},
   {classicBudgetPreset:51},{classicBudgetStamp:undefined},{classicBudgetExecution:'enabled'},
   {classicBudgetStamp:String(BigInt(p.classicBudgetStamp)+BigInt(start.at)*10000n)}])
   assert.equal(classic(bad).classicBudget,null)
 }
 console.log('S3 entry presets: 46 levels, no S4 carry, no threshold inference')
}
const actualFailure=readSessions(outcomePoints([{at:start.at,end:end.at,ms:0,status:'failed',energy:{PowerStateAc:true}}],start.run))[0];
assert.equal(actualFailure.status,'入睡失败');
assert.equal(sleepLossLabel(actualFailure),'插电');
assert.equal(sleepLabels(actualFailure).mode,'—');
// Win5 20261219 02:17. Windows confirmed S4 and interactive return,
// but the application never published Ready before the next suspend.
const win5S4={kind:1,run:'win5-s4',cycle:2,at:1797617502047,tick:48098078,classic:4,ac:true,dc:false,
 pct:-1,returnAt:1797617521629,returnTick:48117671,retry:'none'};
const pendingS4=readSessions([win5S4])[0];
assert.deepEqual([sleepLabels(pendingS4).mode,pendingS4.status,pendingS4.ms,sleepLossLabel(pendingS4)],
 ['S4 休眠','恢复未确认',19582,'插电']);
assert.equal(readSessions([{...win5S4,classic:3}])[0].ms,19582);
for(const invalid of [{classic:undefined},{returnTick:undefined},{returnAt:undefined},{returnAt:win5S4.at},
 {returnTick:win5S4.tick},{returnAt:win5S4.returnAt+90000}]){
 const row=readSessions([{...win5S4,...invalid}])[0];
 assert.deepEqual([row.status,row.ms,row.loss],['记录不完整',null,null]);
}
const lateReady={...end,kind:2,run:win5S4.run,cycle:2,at:win5S4.returnAt+100,tick:win5S4.returnTick+100};
const reconciled=readSessions([win5S4,lateReady]);
assert.deepEqual(reconciled.map(r=>[r.status,r.ms]),[['时长估算',19682]]);
assert.equal(readSessions([win5S4,{...lateReady,cycle:3}])[0].status,'恢复未确认');
assert.deepEqual(readSessions(recentSleepPoints([win5S4]))[0],pendingS4);
console.log('Sleep battery, latest 30 / five per page, game, energy, standby continuity and late 507 checks passed');

import {retryReasons,gameLeaseReceipt,bluetoothReadback,buttonBoundaries,buttonDrain,drainLabel,displayReceipt,sleepTimeline} from '../src/bridge/sleepBattery.ts'
{
 const timing={DurationInUs:41715043,ScreenOffDurationInUs:1045222,FirstDripsEntryInUs:21115744,HwDripsResidencyInUs:19514953}
 const gameReceipt=(...points)=>gameLeaseReceipt({points})
 const held={...start,gamePauseLease:true},returned={...held,gameResumeReturned:true}
 assert.equal(gameReceipt(start,end),null)
 assert.equal(gameReceipt(held,end),'pause-only')
 assert.equal(gameReceipt(returned,end),'resume-returned')
 assert.equal(gameReceipt({...returned,run:undefined},end),null)
 assert.equal(gameReceipt({...returned,gamePauseLease:false},end),null)
 assert.equal(gameReceipt(held,{...end,gameResumeReturned:true}),'pause-only')
 assert.equal(gameReceipt(held,returned,end),null)
 assert.equal(gameReceipt({...returned,gameThreadsRunning:true},end),'threads-running')
 assert.equal(gameReceipt({...held,gameThreadsRunning:true},end),'pause-only')
 const radio=(...points)=>bluetoothReadback({points})
 const off={...start,bluetoothOffReadback:true}
 const restored={...off,bluetoothOnReadback:true}
 assert.equal(radio(start,end),null)
 assert.equal(radio(off,end),'off-only')
 assert.equal(radio(restored,end),'restored')
 assert.equal(radio({...start,bluetoothOnReadback:true}),null)
 assert.equal(radio({...off,bluetoothOnReadback:'true'}),'off-only')
 assert.equal(radio({...restored,run:''}),null)
 assert.equal(radio(restored,{...start,cycle:2}),null)
 assert.equal(radio({...restored,kind:2}),null)
 const interval={at:1000000,end:1041715,ms:40669,status:'entered',timing}
 const retryRow=retry=>readSessions(outcomePoints([{...interval,retry}],'test'))[0]
 for(const retry of [undefined,'none','unknown','toString'])assert.equal(retryReasons(retryRow(retry)),'')
 const retried=retryRow('entry-failure')
 assert.equal(retryReasons(retried),'入睡失败')
 retried.points.push({...start,retry:'entry-failure'},{...end,retry:'unexpected-wake'})
 assert.equal(retryReasons(retried),'入睡失败、意外唤醒')
 assert.equal(retryReasons(retryRow('sleep-timeout')),'入睡超时')
 assert.equal(retryReasons({points:[{outcome:{display:{retry:true}}}]}),'')
 const timeline=(...items)=>sleepTimeline(readSessions(outcomePoints(items,'test'))[0])
 assert.deepEqual(timeline(interval),{standby:true,percentDelivery:null,entryDeliveryUs:null,fanCleanupAfterWakeUs:null,fanWriteCloseUs:null,fanMinimumSkipped:false,fanHostLastPartial:null,fanHostPartialObservedUs:null,fanWriteReturnUs:null,exitCategory:null,audioUs:null,exitUs:null,hibernateHandoff:false,spanMs:41715,readyAt:null,end:1041715,firstUs:21115744,offUs:1045222,postScreenUs:20070522,softwareUs:null,hardwareUs:19514953})
 assert.equal(timeline({...interval,timing:undefined}).hardwareUs,null)
 const swOnly={...interval,timing:{...timing,DripsResidencyInUs:20000000,HwDripsResidencyInUs:0}}
 assert.equal(timeline(swOnly).softwareUs,20000000)
 assert.equal(timeline(swOnly).hardwareUs,0)
 assert.equal(timeline({...swOnly,timing:{...swOnly.timing,DripsResidencyInUs:0}}).softwareUs,0)
 for(const n of [-1,1.5,'1',timing.DurationInUs+1,null]){
  const t=timeline({...interval,timing:{...timing,DripsResidencyInUs:n}})
  assert.equal(t.softwareUs,null)
  assert.equal(t.hardwareUs,19514953)
 }
 const resumedSegment={...swOnly,at:1041715,end:1083430}
 assert.equal(timeline({...swOnly,continuing:true},resumedSegment).softwareUs,40000000)
 assert.equal(timeline({...interval,continuing:true},resumedSegment).softwareUs,null)
 assert.equal(timeline({...swOnly,continuing:true}).softwareUs,null)
 assert.equal(timeline({...interval,timing:{...timing,HwDripsResidencyInUs:0}}).hardwareUs,0)
 assert.equal(timeline({...interval,timing:{...timing,FirstDripsEntryInUs:99999999}}).firstUs,null)
 assert.equal(timeline({...interval,continuing:true}).end,null)
 assert.equal(timeline({...interval,continuing:true},{...interval,at:1041715,end:1083430}).hardwareUs,39029906)
 assert.equal(timeline({...interval,status:'failed',ms:0}).firstUs,null)
 assert.equal(sleepTimeline(pendingS4).firstUs,null)
 assert.equal(sleepTimeline(readSessions([start])[0]).end,null)
 const withReady=(delta,change={})=>sleepTimeline(readSessions([start,{...end,at:interval.end+delta,tick:start.tick+41715+delta,...change},
  ...outcomePoints([interval],start.run)])[0])
 assert.equal(withReady(30).readyAt,1041745)
 assert.equal(withReady(-271).readyAt,1041444)
 assert.equal(withReady(-5001).readyAt,null)
 assert.equal(withReady(5001).readyAt,null)
 assert.equal(withReady(30,{tick:1}).readyAt,null)
 assert.equal(withReady(30,{run:'other'}).readyAt,null)
 assert.equal(timeline({...interval,continuing:true}).spanMs,null)
 assert.equal(timeline({...interval,continuing:true},{...interval,at:1041715,end:1083430}).spanMs,83430)
 const display=d=>displayReceipt(readSessions(outcomePoints([{...interval,display:d}],'display'))[0])
 assert.equal(display(undefined),null)
 assert.equal(display({requested:false,retry:false,skipReason:'user-wake'}).skipLabel,'用户已唤醒')
 assert.equal(display({requested:false,retry:true,skipReason:'coordinator-veto'}).skipLabel,'睡眠协调层未放行')
 assert.equal(display({requested:false,retry:false,skipReason:'not-standalone-entry',notStandalone:true}).skipLabel,'非独立入口')
 for(const skipReason of ['__proto__','constructor','unknown',{}])
  assert.deepEqual(display({requested:false,retry:false,skipReason}),{retry:false,delayUs:null})
 assert.equal(display({requested:false,retry:false,skipReason:'user-wake',notStandalone:true}),null)
 assert.equal(display({requested:true,retry:false,delayUs:1,skipReason:'user-wake'}),null)
 assert.deepEqual(display({requested:false,retry:false}),{retry:false,delayUs:null})
 assert.deepEqual(display({requested:true,retry:false,delayUs:1000200}),{retry:false,delayUs:1000200})
 assert.equal(display({requested:true,retry:false,delayUs:2000001}),null)
 assert.equal(display({requested:true,retry:true,delayUs:3000000}).delayUs,3000000)
 assert.equal(display({requested:false,retry:true,delayUs:100}),null)
 assert.equal(display({requested:true,retry:false}),null)
 // R630: two real DC intervals. Earlier DRIPS is not a shorter post-screen wait.
 for(const [total,off,first,ms,wait] of [[26801900,4056144,24159156,22744,20103012],[32011329,1071368,21220179,30939,20148811]]){
  const t=timeline({...interval,end:interval.at+Math.floor(total/1000),ms,timing:{DurationInUs:total,ScreenOffDurationInUs:off,FirstDripsEntryInUs:first}})
  assert.equal(t.postScreenUs,wait)
 }
 for(const change of [{ScreenOffDurationInUs:undefined},{FirstDripsEntryInUs:0},{FirstDripsEntryInUs:1000},{DurationInUs:1}])
  assert.equal(timeline({...interval,timing:{...timing,...change}}).postScreenUs,null)
 assert.equal(timeline({...interval,continuing:true,timing:undefined},{...interval,at:1041715,end:1083430}).postScreenUs,null)
 assert.equal(sleepTimeline(pendingS4).postScreenUs,null)
 const audioRow={...interval,timing:{...timing,AudioPlaybackInUs:15689940,ExitLatencyInUs:459522}}
 assert.equal(timeline(audioRow).audioUs,15689940)
 assert.equal(timeline(audioRow).exitUs,459522)
 assert.equal(timeline({...audioRow,continuing:true}).exitUs,null)
 const split=timeline({...audioRow,continuing:true},{...audioRow,at:1041715,end:1083430,timing:{...timing,AudioPlaybackInUs:0,ExitLatencyInUs:1000}})
 assert.equal(split.audioUs,15689940)
 assert.equal(split.exitUs,1000)
 for(const v of [0,-1,41715044,'100',0.5]){
  const t=timeline({...interval,timing:{...timing,AudioPlaybackInUs:v,ExitLatencyInUs:v}})
  assert.equal(t.audioUs,v===0?0:null)
  assert.equal(t.exitUs,v===0?0:null)
 }
 console.log('Sleep timeline: 47 checks passed')
 assert.equal(display({requested:false,retry:false,notStandalone:true}).notStandalone,true)
 assert.equal(display({requested:true,retry:false,delayUs:1,notStandalone:true}),null)
 const energy=(start,mid,end,full=100000)=>({PowerStateAc:false,
  ScreenOffEnergyCapacityAtStart:start,ScreenOffEnergyCapacityAtEnd:mid,
  SleepEnergyCapacityAtStart:mid,SleepEnergyCapacityAtEnd:end,BatteryRemainingCapacityOnExit:end,
  ScreenOffFullEnergyCapacityAtStart:full,ScreenOffFullEnergyCapacityAtEnd:full,
  SleepFullEnergyCapacityAtStart:full,SleepFullEnergyCapacityAtEnd:full,BatteryFullChargeCapacityOnExit:full})
 const one={...interval,retry:'none',segment:'31:1',entryReason:1,exitReason:1,energy:energy(80000,79000,70000)}
 const row=readSessions(outcomePoints([one],'test'))[0]
 // Win5 012822 (549b7c07), boot 1 scenario 36. Host close near wake is not
 // an authenticated resource return. Missing audio is not a zero counter.
 const win5Maximum={...one,at:1000000,end:1125714,ms:125614,segment:'1:36',
  energy:energy(41936,41936,41936,68746),
  timing:{DurationInUs:125714416,ScreenOffDurationInUs:98587,FirstDripsEntryInUs:65486796,
   DripsResidencyInUs:59702176,HwDripsResidencyInUs:58772887}}
 const w5=timeline(win5Maximum)
 assert.equal(timeline({...win5Maximum,entryDeliveryUs:125340533}).entryDeliveryUs,125340533)
 for(const v of [-1,125714417,NaN,'1',1.5])assert.equal(timeline({...win5Maximum,entryDeliveryUs:v}).entryDeliveryUs,null)
 assert.equal(timeline({...win5Maximum,segment:undefined,entryDeliveryUs:10}).entryDeliveryUs,null)
 assert.equal(w5.firstUs,65486796)
 assert.equal(w5.postScreenUs,65388209)
 assert.equal(w5.hardwareUs,58772887)
 assert.equal(w5.softwareUs,59702176)
 assert.equal(w5.audioUs,null)
 assert.equal(w5.fanWriteReturnUs,null)
 // Win5 021126 + 021515, writer 17260 only. A quick Host callback cannot
 // stand in for a resource return, a hardware measurement or first DRIPS.
 for(const [segmentId,duration] of [[42,59260404],[45,8920751],[48,2041319],[51,8424791]]){
  const short=timeline({...interval,segment:'1:'+segmentId,end:interval.at+Math.floor(duration/1000),
   ms:Math.floor(duration/1000),timing:{DurationInUs:duration,FirstDripsEntryInUs:0,HwDripsResidencyInUs:0}})
  assert.equal(short.hardwareUs,0)
  assert.equal(short.firstUs,null)
  assert.equal(short.fanWriteReturnUs,null)
 }
 const percentReceipt={...one,percentDeliveryUs:22000000,percentDeliveryLevel:89}
 assert.deepEqual(timeline(percentReceipt).percentDelivery,{us:22000000,level:89})
 for(const change of [{segment:undefined},{percentDeliveryUs:0},{percentDeliveryUs:timing.DurationInUs},
   {percentDeliveryLevel:101},{percentDeliveryLevel:89.3},{percentDeliveryLevel:'89'},{percentDeliveryLevel:undefined}])
  assert.equal(timeline({...percentReceipt,...change}).percentDelivery,null)
 const close={...one,fanWriteCloseUs:13000,fanMinimumSkip:'unverified-backend'}
 assert.equal(timeline(close).fanWriteCloseUs,13000)
 assert.equal(timeline(close).fanMinimumSkipped,true)
 const bare={...close,entryReason:1,fanWriteCloseUs:undefined,fanMinimumBoundaryUs:6899}
 assert.equal(timeline(bare).fanMinimumSkipped,true)
 const ack={...bare,fanResumeNoticeUs:100000,fanCleanupAckUs:186027}
 assert.equal(timeline(ack).fanCleanupAfterWakeUs,86027)
 // Native dispatch return, not the earlier Host acceptance or a physical stop.
 for(const [id,total,ms,boundary,wake,returned,delta] of [
  [83,13321437,13273,33135,13042414,13128362,85948],
  [89,4945712,4885,48729,4569936,4633205,63269]
 ]){
  const short={...bare,segment:'1:'+id,at:1000000,end:1000000+Math.floor(total/1000),ms,
   timing:{DurationInUs:total},fanMinimumBoundaryUs:boundary,fanResumeNoticeUs:wake,fanCleanupAckUs:returned}
  assert.equal(timeline(short).fanCleanupAfterWakeUs,delta)
  assert.equal(timeline(short).fanWriteReturnUs,null)
 }
 for(const bad of [{fanMinimumSkip:undefined},{fanResumeNoticeUs:6899},{fanCleanupAckUs:100000},
  {fanCleanupAckUs:timing.DurationInUs},{fanResumeNoticeUs:'100000'},{fanWriteCloseUs:8000}])
  assert.equal(timeline({...ack,...bad}).fanCleanupAfterWakeUs,null)
 assert.equal(timeline(bare).fanWriteCloseUs,null)
 for(const bad of [{entryReason:55},{fanMinimumBoundaryUs:1000000},{fanMinimumBoundaryUs:-1},{fanMinimumBoundaryUs:'6899'}])
  assert.equal(timeline({...bare,...bad}).fanMinimumSkipped,false)
 for(const us of [undefined,12999,timing.DurationInUs,NaN,'14000'])
  assert.equal(timeline({...close,fanHostLastPartial:'mid',fanHostPartialObservedUs:us}).fanHostPartialObservedUs,null)
 assert.equal(timeline({...close,fanHostPartialObservedUs:14000}).fanHostPartialObservedUs,null)
 for(const tag of ['mid','unspecified']){
  assert.equal(timeline({...close,fanHostLastPartial:tag}).fanHostLastPartial,tag)
  assert.equal(timeline({...close,fanWriteCloseUs:undefined,fanHostLastPartial:tag}).fanHostLastPartial,null)
 }
 assert.equal(timeline({...close,fanHostLastPartial:'ok'}).fanHostLastPartial,null)
 assert.equal(timeline(close).fanWriteReturnUs,null)
 for(const bad of [{segment:undefined},{fanWriteCloseUs:-1},{fanWriteCloseUs:'13000'},{fanWriteReturnUs:12999},
  {fanWriteCloseUs:timing.DurationInUs},{fanMinimumSkip:'unknown'},{status:'failed'}])
  assert.equal(timeline({...close,...bad}).fanMinimumSkipped,false)
 const fan={...one,fanWriteReturnUs:396425}
 assert.equal(timeline(fan).fanWriteReturnUs,396425)
 for(const change of [{segment:undefined},{timing:undefined},{fanWriteReturnUs:-1},{fanWriteReturnUs:1.5},
  {fanWriteReturnUs:timing.DurationInUs},{fanWriteReturnUs:'396425'}])
  assert.equal(timeline({...fan,...change}).fanWriteReturnUs,null)
 const handoff={...one,exitReason:20,handoffSegment:one.segment}
 assert.equal(timeline(handoff).exitCategory,'转交休眠（触发原因未知）')
 for(const [exitReason,label] of [[1,'电源键路径'],[5,'供电变化相关亮屏'],[28,'连接充电器']])
  assert.equal(timeline({...one,exitReason}).exitCategory,label)
 for(const change of [{exitReason:55},{exitReason:20},{exitReason:999},{exitReason:'1'},{segment:undefined},
  {segment:'0:1'},{handoffSegment:'31:2'},{continuing:true},{nextSegment:'31:2'},{status:'failed',ms:0}])
  assert.equal(timeline({...one,...change}).exitCategory,null)
 assert.equal(timeline(handoff).hibernateHandoff,true)
 assert.deepEqual(buttonBoundaries(row),{entry:true,exit:true})
 const boundary=o=>buttonBoundaries(readSessions(outcomePoints([o],'test'))[0])
 assert.deepEqual(boundary(interval),{entry:false,exit:false})
 // Internal SetSuspendState can have the same Windows reason as a button.
 for(const retry of ['sleep-timeout','unexpected-wake','entry-failure',undefined,'invalid']){
  const event={...one,retry}
  assert.deepEqual(boundary(event),{entry:false,exit:true})
  assert.equal(buttonDrain(readSessions(outcomePoints([event],'test'))[0]),null)
 }
 const tagged={...row,points:[...row.points,{...start,retry:'sleep-timeout'}]}
 assert.equal(buttonBoundaries(tagged).entry,false)
 assert.equal(buttonDrain(tagged),null)
 assert.deepEqual(boundary(handoff),{entry:true,exit:false})
 assert.deepEqual(boundary({...one,entryReason:11,exitReason:5}),{entry:false,exit:false})
 assert.equal(sleepTimeline(pendingS4).readyAt,null)
 for(const classic of [3,4]){
  const p={...start,classic,at:interval.at},q={...end,at:interval.end,tick:start.tick+41715}
  const system=outcomePoints([handoff],p.run)
  const rows=readSessions(recentSleepPoints([p,q,...system]))
  assert.equal(rows.length,2)
  const s0=rows.find(r=>sleepLabels(r).mode==='S0 睡眠')
  const other=rows.find(r=>sleepLabels(r).mode===(classic===3?'S3 睡眠':'S4 休眠'))
  assert.equal(sleepTimeline(s0).readyAt,null)
  assert.equal(sleepTimeline(other).readyAt,q.at)
  assert.equal(rows.at(-1),other)
  assert.equal(sleepTimeline(readSessions([p,{...q,tick:p.tick}])[0]).readyAt,null)
  assert.equal(sleepTimeline(other).standby,false)
  assert.equal(sleepTimeline(readSessions([{...start},q,...system])[0]).readyAt,null)
 }
 assert.equal(timeline({...handoff,handoffSegment:'31:2'}).hibernateHandoff,false)
 assert.equal(timeline({...handoff,exitReason:1}).hibernateHandoff,false)
 assert.equal(timeline(interval).hibernateHandoff,false)
 assert.equal(readSessions(outcomePoints([{...one,continuing:true,nextSegment:'31:1'},
  {...handoff,at:one.end,end:one.end+41715}],'direct')).length,2)
 const drain=(...items)=>buttonDrain({...row,end:items.at(-1).end,points:outcomePoints(items,'test')})
 assert.equal(drainLabel(buttonDrain(row)),'10.00%')
 assert.equal(drainLabel(drain({...one,energy:energy(80000,79000,70001)})),'9.99%')
 assert.equal(drain({...one,energy:energy(72533,72533,72533)}).used,0)
 const a={...one,continuing:true,exitReason:55,nextSegment:'31:2',energy:energy(80000,79000,75000)}
 const b={...one,segment:'31:2',entryReason:55,at:a.end,end:a.end+41715,energy:energy(75000,74000,70000)}
 assert.equal(drainLabel(drain(a,b)),'10.00%')
 assert.deepEqual(drain(a,b),{used:10000,full:100000,preparation:2000,sleep:8000})
 assert.equal(drainLabel(drain(a,b),'preparation'),'2.00%')
 assert.equal(drainLabel(drain(a,b),'sleep'),'8.00%')
 const prepOnly=drain({...one,energy:energy(80000,79999,79999)})
 assert.equal(drainLabel(prepOnly,'sleep'),'电量读数未变')
 assert.equal(drainLabel(prepOnly,'preparation'),'<0.01%')
 assert.equal(drainLabel(null,'sleep'),'—')
 assert.equal(drainLabel(drain({...one,energy:energy(80000,80000,70000)}),'preparation'),'电量读数未变')
 for(const change of [{segment:undefined},{entryReason:55},{exitReason:null},{continuing:0},{energy:energy(80000,81000,70000)},
  {energy:{...one.energy,PowerStateAc:true}},{energy:{...one.energy,BatteryRemainingCapacityOnExit:undefined}}])
  assert.equal(drain({...one,...change}),null)
 for(const segment of ['31:1','32:2'])assert.equal(drain({...a,nextSegment:segment},{...b,segment}),null)
 for(const change of [{at:a.end+17},{segment:'31:3'},{energy:energy(74999,74000,70000)}])assert.equal(drain(a,{...b,...change}),null)
 assert.equal(buttonDrain({...row,end:b.end,points:[...outcomePoints([a],'a'),...outcomePoints([b],'b')]}),null)
 assert.equal(buttonDrain(pendingS4),null)
 // Clock tolerance in the history list must not turn conflicting accounting
 // into a complete DC budget. Preserve the actual, matched S4 handoff.
 for(const bad of [{segment:'0:1'},{segment:'31:0'},{segment:'31:01'},{nextSegment:'31:2'},
  {handoffSegment:'31:1'},{exitReason:20},{exitReason:20,handoffSegment:'31:2'}])
  assert.equal(drain({...one,...bad}),null,JSON.stringify(bad))
 assert.equal(drain({...a,handoffSegment:a.segment},b),null)
 assert.equal(drain({...a,exitReason:20,handoffSegment:a.segment},b),null)
 assert.equal(drainLabel(drain(handoff)),'10.00%')
 assert.equal(drainLabel(drain(a,{...b,at:a.end+16,end:b.end+16})),'10.00%')
 // Replay the same counters through persistence, the status card and detail projection.
 // ROGX 12728/12736: three different clocks. No proof of timer causality or RTC cleanup.
 const project=facts=>{
  const saved=JSON.parse(JSON.stringify(recentSleepPoints(outcomePoints(facts,'field-model'))))
  const sessions=readSessions(saved)
  assert.equal(sessions.length,1)
  return sleepStatus(sessions[0])
 }
 const ac=project([{at:1000000,end:1201446,ms:200383,status:'entered',retry:'none',
  segment:'31:19',entryReason:11,exitReason:1,energy:{PowerStateAc:true},
  timing:{DurationInUs:201446515,ScreenOffDurationInUs:1061804,FirstDripsEntryInUs:21130024,
   DripsResidencyInUs:179879315,HwDripsResidencyInUs:179087737,AudioPlaybackInUs:0,ExitLatencyInUs:431055}}])
 assert.deepEqual([ac.row.ms,ac.timeline.spanMs,ac.timeline.hardwareUs,ac.timeline.softwareUs],
  [200383,201446,179087737,179879315])
 assert.equal(ac.timeline.postScreenUs,20068220)
 assert.equal(ac.timeline.audioUs,0)
 assert.equal(ac.timeline.fanWriteReturnUs,null)
 assert.equal(buttonDrain(ac.row),null)
 // Archived 8213..8235, rebased times. The second preparation uses 48 units.
 // An observed loss over 5% at exit is not an in-sleep threshold callback.
 const firstPart={at:1000000,end:1452195,ms:451092,status:'entered',retry:'none',
  segment:'24:11',nextSegment:'24:13',entryReason:1,exitReason:55,continuing:true,energy:energy(65754,65754,65657,72565)}
 const secondPart={at:1452194,end:107982805,ms:106520590,status:'entered',retry:'none',
  segment:'24:13',entryReason:55,exitReason:1,energy:energy(65657,65609,60131,72565)}
 const dc=project([firstPart,secondPart])
 assert.deepEqual(buttonDrain(dc.row),{full:72565,used:5623,preparation:48,sleep:5575})
 assert.ok(Math.abs(dc.row.loss-5575*100/72565)<1e-8)
 assert.equal(dc.guard.triggered,false)
 assert.equal(buttonDrain(project([firstPart]).row),null)
 assert.equal(buttonDrain(project([firstPart,{...secondPart,segment:'24:14'}]).row),null)
 // The card, list and detail have a common projection; the older row.ms/loss
 // remain sleep-only, never a proxy for total standby or an S4 trigger.
 assert.equal(ac.durationMs,201446)
 assert.equal(ac.drain,null)
 assert.equal(dc.durationMs,secondPart.end-firstPart.at)
 assert.equal(dc.lossText,'7.74%')
 assert.equal(dc.energyBasis,'session')
 assert.deepEqual(dc.drain,buttonDrain(dc.row))
 assert.equal(dc.budget,null)
 const stamped=(o,pct)=>({...o,budgetExecution:'statistics-only',budgetPreset:pct,budgetStamp:String(116444736000000000n+BigInt(pct))})
 for(const pct of [5,7,8,10,50]){
  const a=stamped(firstPart,pct),b=stamped(secondPart,pct)
  assert.deepEqual(project([a,b]).budget,{percent:pct,reached:pct<=7})
  const cut=65754-Math.ceil(72565*pct/100)
  assert.equal(project([a,b]).cutoffPercent,cut*100/72565)
  assert.equal(project([a,b]).excessPoints,pct<=7?(cut-60131)*100/72565:null)
  for(const mod of [{budgetStamp:undefined},{budgetExecution:'unknown'},{budgetPreset:4},{budgetStamp:String(BigInt(a.budgetStamp)+64n)}])
   assert.equal(project([a,{...b,...mod}]).budget,null)
 }
 const timedSecond={...stamped(secondPart,5),timing:{DurationInUs:106530611233,ScreenOffDurationInUs:10020036}}
 const atFive=stamped(firstPart,5)
 assert.deepEqual(project([atFive,timedSecond]).budgetInterval,
  {phase:'sleep',before:65609,after:60131,cutoff:62125,spanUs:106520591197})
 assert.equal(project([atFive,stamped(secondPart,5)]).budgetInterval.spanUs,null)
 assert.equal(project([atFive,{...timedSecond,timing:{...timedSecond.timing,ScreenOffDurationInUs:1}}]).budgetInterval.spanUs,null)
 assert.equal(project([atFive,stamped(secondPart,6)]).budgetInterval,null)
 assert.equal(project([stamped(firstPart,10),stamped(secondPart,10)]).budgetInterval,null)
 assert.deepEqual(project([atFive,{...timedSecond,energy:energy(65657,62125,60131,72565)}]).budgetInterval,
  {phase:'preparation',before:65657,after:62125,cutoff:62125,spanUs:10020036})
 const absolute=sleepStatus(dc.row,72565).capacity
 assert.equal(absolute.wh,5.623)
 assert.equal(absolute.from,65754*100/72565)
 assert.equal(absolute.to,60131*100/72565)
 assert.equal(sleepStatus(dc.row,72564).capacity.wh,null)
 const prepSample={...one,energy:{...energy(65000,64347,64347,65294),EnergyDrain:8}}
 const onlyPrep=project([prepSample])
 assert.equal(onlyPrep.row.loss,null)
 assert.equal(onlyPrep.lossText,'1.00%')
 assert.equal(onlyPrep.drain.sleep,0)
 assert.equal(onlyPrep.drain.preparation,653)
 for(const entryReason of [11,12,15]){
  const other=project([{...prepSample,entryReason}])
  assert.equal(other.lossText,onlyPrep.lossText)
  assert.equal(buttonDrain(other.row),null)
 }
 for(const entryReason of [55,-1,undefined,NaN,'1']){
  const other=project([{...prepSample,entryReason}])
  assert.equal(other.drain,null)
 }
 const legacy=project([{...one,segment:undefined}])
 assert.equal(legacy.energyBasis,'sleep')
 assert.equal(legacy.drain,null)
 assert.equal(project([firstPart]).durationMs,null)
 assert.equal(project([firstPart,{...secondPart,segment:'24:14'}]).drain,null)
 assert.equal(project([{...one,energy:energy(80000,80000,80000)}]).lossText,'0.00%')
 assert.equal(project([{...one,energy:energy(80000,79500,70001)}]).lossText,'9.99%')
 assert.equal(project([{...one,energy:energy(80000,79500,70000)}]).lossText,'10.00%')
 console.log('Standby status: ROGX counters and two-part DC accounting passed')
 console.log('Button drain and display guards passed')
}

import {sleepStatus,sleepProtection,sleepCapacity} from '../src/bridge/sleepStatus.ts'
{
 // ROGX R21361225ac91bf52, measured zero is not an absent counter.
 const observe=(hw,change={})=>sleepStatus(readSessions(outcomePoints([{
   at:1000000,end:1120092,status:'entered',ms:119016,
   timing:{DurationInUs:120092434,ScreenOffDurationInUs:1074841,DripsResidencyInUs:0,HwDripsResidencyInUs:hw},
   ...change
 }],'hw-readback'))[0])
 const zero=observe(0)
 assert.equal(zero.zeroHardware,true)
 assert.equal(zero.durationMs,120092)
 assert.equal(zero.row.ms,119016)
 assert.equal(zero.timeline.firstUs,null)
 for(const hw of [undefined,null,-1,1,120092435,'0',false])assert.equal(observe(hw).zeroHardware,false)
 for(const change of [{status:'failed',ms:0},{continuing:true},{ms:0}])assert.equal(observe(0,change).zeroHardware,false)
 const retried=observe(0,{retry:'entry-failure',retryAt:999999})
 assert.equal(retried.zeroHardware,true)
 assert.equal(retried.guard.outcome,'recovered')
}
{
 // Win5 2026-12-26 23:31 export, pid 7060. Ready/tick correspond to
 // journal commits, not a claim that the WebView captured those exact ms.
 // Use synthetic paths; never depend on installed games or a user's library.
 const identity={name:'game',title:'Test game',path:'D:/Sample/Game.exe'}
 const run='win5-7060'
 const samples=[
  [1798284992754,170421,1798286236825,1414484,1798284992721,1798286237145,1239377,28015,27332],
  [1798286896010,2073671,1798292035216,7212875,1798286886008,1798292034904,5138498,21866,21182],
  [1798292039923,7217578,1798298629772,13807437,1798292034905,1798298629713,6589779,21182,20494]
 ]
 function records(games){
  return samples.flatMap(([t,tick,w,ready,at,end,ms,before,after],i)=>{
   const base={cycle:i+1,run,dc:true,pct:-1,ac:false,retry:'none'}
   return [{...base,kind:1,at:t,tick,game:games[i]},{...base,kind:2,at:w,tick:ready},
    ...outcomePoints([{at,end,ms,status:'entered',continuing:i===1,retry:'none',
     energy:{PowerStateAc:false,SleepFullEnergyCapacityAtStart:68328,SleepFullEnergyCapacityAtEnd:68328,
      SleepEnergyCapacityAtStart:before,SleepEnergyCapacityAtEnd:after}}],run)]
  })
 }
 const restored=games=>readSessions(JSON.parse(JSON.stringify(recentSleepPoints(records(games))))).map(r=>sleepStatus(r,68328))
 const rows=restored([identity,identity,null])
 assert.equal(rows.length,2)
 assert.deepEqual(rows.map(r=>r.path),[identity.path,identity.path])
 assert.deepEqual(rows.map(r=>r.row.ms),[1239377,11728277])
 assert.deepEqual(rows.map(r=>r.capacity.wh),[.683,1.372])
 assert.equal(sleepCapacity(rows[0].row,60000).wh,null)
 assert.equal(restored([identity,null,null])[1].path,'')
 assert.equal(restored([null,null,identity])[1].path,identity.path)
 assert.equal(restored([null,{desktop:true},identity])[1].path,'')
 assert.equal(restored([identity,{name:'other'},identity])[1].path,'')
 assert.equal(sleepCapacity({...rows[0].row,mixed:true},68328),null)
 assert.equal(sleepCapacity({...rows[0].row,ac:true},68328),null)
 assert.equal(sleepStatus(readSessions([start])[0]).guard.outcome,'unknown')
 const event=(change)=>sleepProtection(readSessions(outcomePoints([{at:2000,end:12000,ms:9200,
   status:'entered',retry:'unexpected-wake',retryAt:1800,...change}],run))[0])
 const rejected={status:'rejected',retry:'entry-failure',ms:0,end:2000,retryAt:2000}
 for(const terminalStatus of ['canceled','privilege-denied','full-s4-not-verified','journal-unconfirmed',
     'unknown-after-charge','rejected','accepted-pending-confirmation']){
   const g=event({...rejected,terminalStatus})
   assert.equal(g.terminal,terminalStatus)
   assert.equal(g.outcome,'failed')
 }
 for(const invalid of [{retryAt:1999},{retry:'unexpected-wake'},{status:'entered'},{terminalStatus:'prepared-only'},
                        {retry:'none'},{end:2001},{terminalStatus:'confirmed'}])
   assert.equal(event({...rejected,terminalStatus:'rejected',...invalid}).terminal,null)
 assert.equal(event({}).outcome,'recovered')
 assert.equal(event({}).actionAt,1800)
 assert.equal(event({retryAt:14000}).actionAt,null)
 assert.equal(event({retry:'none',status:'unexpected'}).outcome,'off')
 assert.equal(event({status:'rejected',ms:0,end:2000}).outcome,'failed')
 assert.equal(event({status:'failed',ms:0}).outcome,'failed')
 assert.equal(event({continuing:true}).outcome,'unverified')
 assert.equal(event({retry:'none',display:{retry:true,requested:false}}).triggered,false)
 assert.equal(event({retry:'none',display:{retry:true,requested:true,delayUs:200000}}).actionAt,2200)
 assert.equal(event({retry:'none',display:{retry:false,requested:true,delayUs:200000}}).triggered,false)
 assert.equal(sleepProtection(readSessions([{...start,retry:'sleep-timeout'}])[0]).outcome,'unverified')
 assert.equal(sleepProtection(readSessions([{...start,retry:'unexpected-wake'},end])[0]).outcome,'unverified')
 console.log('Sleep status: Win5 timings, cover ownership, retry evidence and mWh guards passed')
}

// Optional cross-language test: feed stdout of sleep_battery_history_native_selftest.
// This is a fixture receipt, never an input to the product or to a power action.
if(process.argv.includes('--native-s3-stdin')||process.argv.includes('--native')){
 let raw
 if(process.argv.includes('--native')){
  const path=await import('node:path')
  const {spawnSync}=await import('node:child_process')
  const {withCalibrationRun}=await import('./fixtures/hc_reviewed_calibration/toolchain.mjs')
  const {monitorWorkspaceMsvc}=await import('./fixtures/monitor_workspace_msvc.mjs')
  const repo=path.resolve(import.meta.dirname,'..'),workspace=path.resolve(repo,'../../..')
  assert.equal(path.relative('G:/YeManCC-Work/Mainline/YeManCC-source/YeManCC',repo),'')
  let terminal=true
  await withCalibrationRun(workspace,true,out=>{
   const {vc,env}=monitorWorkspaceMsvc(out)
   const exec=(exe,args,timeout)=>{
    terminal=false
    const r=spawnSync(exe,args,{cwd:out,env,encoding:'utf8',timeout,windowsHide:true})
    terminal=Number.isInteger(r.status)&&!r.error&&!r.signal
    assert(terminal&&r.status===0,[r.status,r.error?.message,r.stdout,r.stderr].join(' '))
    return r.stdout
   }
   const exe=path.join(out,'history.exe')
   exec(vc,['/nologo','/std:c++20','/DNOMINMAX','/DUNICODE','/D_UNICODE','/utf-8','/EHsc','/W4','/WX','/wd4505','/MT','/O1',
    '/I'+repo+'/native','/I'+repo+'/deps/json',path.join(repo,'tools/sleep_battery_history_native_selftest.cpp'),
    '/Fo'+out+'/history.obj','/Fe'+exe,'user32.lib'],60000)
   raw=exec(exe,['--crossed'],10000)
  },()=>terminal)
 }

 const {readFileSync}=await import('node:fs')
 const [wire,...verdicts]=(raw??readFileSync(0,'utf8')).trim().split(/\r?\n/)
 assert.equal(verdicts.length,3)
 assert.ok(verdicts.every(line=>line.startsWith('PASS ')))
 const native=JSON.parse(wire)
 if(raw!==undefined){
  assert.equal(native.length,4)
  const crossed=native.pop()
  assert.deepEqual(crossed.map(o=>o.segment),['1:74','1:86'])
  for(const o of crossed){
   const [session]=readSessions(outcomePoints([o],'native-crossed'))
   const view=sleepStatus(session)
   assert.equal(view.timeline.firstUs,o.segment==='1:74'?69175815:null)
   assert.equal(o.budgetPreset,undefined)
   assert.ok(!view.budget)
  }
  console.log('PASS Win5 100851: 74 exact first DRIPS, 86 no DRIPS, no inferred budget')
 }
 if(native.length===3){
  const [session]=readSessions(outcomePoints([native.pop()],'native-s0'))
  const view=sleepStatus(session)
  assert.equal(view.timeline.fanHostLastPartial,'mid')
  assert.equal(view.timeline.fanHostPartialObservedUs,240000)
  assert.equal(view.timeline.fanWriteCloseUs,121000)
  assert.equal(view.timeline.fanWriteReturnUs,395000)
  assert.equal(view.timeline.fanMinimumSkipped,true)
  assert.deepEqual(view.budget,{percent:10,reached:true})
  assert.equal(view.lossText,'10.00%')
  assert.equal(view.timeline.firstUs,21130000)
  assert.equal(view.timeline.postScreenUs,20068000)
  console.log('PASS native S0 close and partial receipt -> log and panel, exact DC boundary')
 }
 assert.equal(native.length,2)
 const project=points=>sleepStatus(readSessions(recentSleepPoints(points))[0])
 const original=project(native)
 assert.equal(original.classicBudget,10)
 assert.deepEqual(original.classicPack,{before:33400,full:40000,ageUs:35000,cutoff:29400})
 assert.equal(original.budget,null)
 assert.equal(original.cutoffPercent,null)
 assert.equal(original.timeline.standby,false)
 assert.equal(original.timeline.firstUs,null)
 assert.equal(original.row.loss,null)
 assert.equal(project([{...native[0],classic:4},native[1]]).classicPack,null)
 assert.equal(project([native[0],{...native[1],ac:true}]).classicPack,null)
 console.log('PASS native S3 snapshot -> history -> selected dashboard, no inferred discharge')
}
