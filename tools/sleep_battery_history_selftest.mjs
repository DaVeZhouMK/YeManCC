import {latestPercent,monitorPercent,pairs} from '../src/bridge/sleepBattery.ts';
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
assert.equal(lossText({}),'3.49%');
assert.equal(lossText({},[start,end]),'3.49%');
assert.equal(lossText({SleepEnergyCapacityAtStart:42200,SleepEnergyCapacityAtEnd:41509}),'1%');
assert.equal(lossText({SleepEnergyCapacityAtEnd:40816}),'<0.01%');
assert.equal(lossText({PowerStateAc:true},[start,end]),'插电');
assert.equal(lossText({SleepEnergyCapacityAtEnd:40817,EnergyDrain:0}),'无变化');
assert.equal(lossText({SleepEnergyCapacityAtEnd:undefined},[start,end]),'4%');
for(const change of [{SleepEnergyCapacityAtEnd:40817},{SleepFullEnergyCapacityAtStart:65294},
 {SleepEnergyCapacityAtEnd:51000},{SleepEnergyCapacityAtEnd:0},{SleepEnergyCapacityAtStart:4294967295}]){
 assert.equal(lossText(change,[start,end]),'—');
}
console.log('Sleep battery forward/reverse, latest-five, per-cycle game and energy checks passed');
