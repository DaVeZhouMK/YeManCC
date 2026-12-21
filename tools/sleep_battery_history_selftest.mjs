import {sleepLabels,latestPercent,monitorPercent,pairs} from '../src/bridge/sleepBattery.ts';
import assert from 'node:assert/strict';
import {recentSleepPoints,outcomePoints,sleepSessions as readSessions} from '../src/bridge/sleepBattery.ts';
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
assert.deepEqual(kept.map(p=>p.cycle),[3,3,4,4,5,5,6,6,7]);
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
assert.equal(readSessions(recentSleepPoints([...sixCycles,...outcome('rejected',9000000)])).length,5);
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
assert.equal(readSessions(cached).length,5);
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
assert.deepEqual(readSessions(correctedCache).map(r=>r.ms),[600000,600000,600000,600000,null]);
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
console.log('Sleep battery, latest five, game, energy, standby continuity and late 507 checks passed');
