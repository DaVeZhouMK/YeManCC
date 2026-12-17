import assert from 'node:assert/strict'
import fs from 'node:fs'
import {createPerformanceMemoryFixture,evaluatePerformanceModule as evaluate} from './fixtures/performance_memory_fixture.mjs'
const source=name=>fs.readFileSync('src/bridge/'+name+'.ts','utf8')
const f=createPerformanceMemoryFixture({dedicated:true})
const game=f.game, plan={ac:54,dc:31}, journal=new Map(), writes=[]
const localStorage={getItem:k=>journal.get(k)??null,setItem:(k,v)=>journal.set(k,v),removeItem:k=>journal.delete(k)}
const brightness=evaluate(source('brightnessRestore'),{},{localStorage})
const setPlan=key=>async(_group,_field,value)=>{plan[key]=Number(value);return {exitCode:0}}
let changeOnConfirm=false,changeOnRead=false,changeOnActivate=false,activations=0
const flip=()=>{side=side==='ac'?'dc':'ac'}
const boot=evaluate(source('bootModePlatform'),{
 './brightnessRestore':brightness,'./ipc':{},'./settingsRepository':f.settingsRepository,
 './bootModeGlobalPreferences':{captureBootPreferenceWrite:o=>o},
 './api':{display:{getModes:async()=>({modes:[],powerCurrent:()=>true})},
   registry:{read:async(_root,_path,name)=>{const value=plan[name==='ACSettingIndex'?'ac':'dc'];if(changeOnRead)flip();return value}},
   shell:{run:async()=>{activations++;if(changeOnActivate)flip();return {exitCode:0}}}},
 './yeman':{PW:{YEMAN:'ymcc'},getActiveScheme:async()=>'ymcc',detectPowerModeReliable:async()=>side,
   setAcValueIndex:setPlan('ac'),setDcValueIndex:setPlan('dc')},
 './powerLifecycleState':{captureSharedPowerPublicationPermit:()=>({wire:{powerScope:[1,0,0]},current:()=>true}),confirmSharedPowerPublication:async()=>{if(changeOnConfirm)side='dc';return true}}
})
let side='ac', change, supply, fail=false, late, bad, rejectWrite=false, generation=1
let ready=true,powerReady=true,readiness,reads=0
const target=evaluate(source('gameCustomProfileTarget'),{'./gamePolicyHysteresis':{gamePolicyKey:g=>g.name}})
const timers=new Set()
function mount(schedule){
 const api=evaluate(source('menuBrightness'),{
  './brightnessRestore':brightness,
  './ipc':{invoke:async(cmd,a)=>{
   assert.equal(cmd,'game.menuLevel')
   assert.equal(a.action,'display.brightness')
   if('value' in a){
    assert.equal(a.source,side)
    assert.equal(a.expected,plan[side])
    writes.push(a.value)
    if(rejectWrite)return {ok:false}
    plan[side]=a.value
   }else{
    reads++
    if(late){const cb=late;late=null;cb()}
   }
   return {ok:true,source:side,value:plan[side]}
  }},
  './powerLifecycleState':{captureSharedPowerPublicationPermit:()=>{
   if(!powerReady)return
   const acquired=generation
   return {operationKey:String(acquired),current:()=>powerReady&&generation===acquired,wire:{}}
  }},
  './powerSource':{onPowerSourceNotification:(_,cb)=>{supply=cb;return ()=>{}}},
  './gamePolicyTarget':{getPolicyGame:()=>f.game,isPolicyGameCurrent:()=>ready,subscribePolicyGameReadiness:cb=>{readiness=cb;return ()=>{}},subscribePolicyGameStatus:cb=>{change=cb;return ()=>{}}},
  './gameCustomProfileTarget':target,'./settingsRepository':f.settingsRepository,
  './performanceSchedule':{...schedule,loadGameCustomConfig:async(...args)=>{
   if(fail)throw Error()
   const config=await schedule.loadGameCustomConfig(...args)
   if(bad!==undefined)config.entries['game.exe'].menuBrightness=bad
   return config
  }}
 },{setTimeout:(cb,ms)=>{assert.equal(ms,1000);timers.add(cb);return cb},clearTimeout:cb=>timers.delete(cb)})
 return {...api,stop:api.startMenuBrightness()}
}
let ui=mount(f.schedule)
async function settle(){
 for(let i=0;i<100&&ui.brightnessBusy.value;i++)await new Promise(resolve=>setImmediate(resolve))
 assert.equal(ui.brightnessBusy.value,false)
}
async function select(g){f.setGame(g);change();await settle()}
const hide=ui.showBrightness()
await settle()
assert.equal(ui.brightnessView.value.dedicated,true)
assert.equal(writes.length,0)
await ui.commitBrightness(82)
await settle()
assert.equal(plan.ac,82)
assert.equal((await f.newSchedule().loadGameCustomConfig()).entries['game.exe'].menuBrightness,82)
hide();ui.stop()
const schedule=f.newSchedule()
ui=mount(schedule)
await select(null)
assert.equal(plan.ac,54)
await select(game)
assert.equal(plan.ac,82)
side='dc';supply();await settle()
assert.equal(plan.dc,82)
await select({...game,name:'other.exe',pid:33})
assert.equal(plan.dc,31)
side='ac';supply();await settle()
assert.equal(plan.ac,54)
assert.equal(journal.size,0)
await select(game)
const captured=target.captureGameCustomProfileTarget(game,f.settingsRepository.getSettingsGeneration())
await assert.rejects(schedule.patchGameCustomProfile(captured,{menuBrightness:11},undefined,
 {expectedBrightness:66}),/专属亮度已变化/)
assert.equal((await f.newSchedule().loadGameCustomConfig()).entries['game.exe'].menuBrightness,82)
await schedule.patchGameCustomProfile(captured,{enabled:false})
await settle()
assert.equal(plan.ac,54)
await schedule.patchGameCustomProfile(captured,{enabled:true})
await settle()
assert.equal(plan.ac,82)
const other={...game,name:'other.exe',pid:33,processCreated:'created-33'}
await select(other)
const second=target.captureGameCustomProfileTarget(other,f.settingsRepository.getSettingsGeneration())
const seed=(await schedule.loadGameCustomConfig()).entries['game.exe']
await schedule.patchGameCustomProfile(second,{enabled:true},{...seed,menuBrightness:10})
await settle()
assert.equal(plan.ac,10)
await select(game)
assert.equal(plan.ac,82)
await select(other)
assert.equal(plan.ac,10)
rejectWrite=true
await select(null)
assert.equal(plan.ac,10)
assert.equal(journal.size,1)
rejectWrite=false
assert.equal(timers.size,1)
const [retry]=timers
retry();await settle()
assert.equal(timers.size,0)
assert.equal(plan.ac,54)
assert.equal(journal.size,0)
await select(game)
rejectWrite=true
await select(null)
const [cancelled]=timers
assert.equal(timers.size,1)
rejectWrite=false
await select(other)
assert.equal(timers.size,0)
cancelled();await settle()
assert.equal(plan.ac,10)
await select(null)
assert.equal(plan.ac,54)
await select(game)
rejectWrite=true
await select(null)
const [last]=timers
last();await settle()
assert.equal(timers.size,0)
assert.equal(journal.size,1)
rejectWrite=false
await ui.refreshBrightness()
assert.equal(plan.ac,54)
assert.equal(journal.size,0)
const noProfile={...game,name:'plain.exe',pid:44,processCreated:'created-44'}
for(const fallback of ['missing','invalid','read-error']){
 await select(game)
 rejectWrite=true
 bad=fallback==='invalid'?'99':undefined
 fail=fallback==='read-error'
 await select(fallback==='missing'?noProfile:game)
 assert.equal(plan.ac,82)
 assert.equal(timers.size,1,fallback)
 rejectWrite=false
 const [retryRestore]=timers
 retryRestore();await settle()
 assert.equal(plan.ac,54)
 assert.equal(journal.size,0)
 assert.equal(timers.size,0)
 bad=undefined
 fail=false
}
for(const reason of ['power','game']){
 await select(game)
 rejectWrite=true
 await select(noProfile)
 const [obsolete]=timers
 rejectWrite=false
 const before=writes.length
 if(reason==='power')generation++
 else f.setGame(other)
 obsolete();await settle()
 assert.equal(writes.length,before)
 assert.equal(journal.size,1)
 supply();await settle()
 assert.equal(plan.ac,reason==='power'?54:10)
 await select(null)
 assert.equal(plan.ac,54)
 assert.equal(timers.size,0)
}
// Readiness and the AC/DC notification can arrive in either order. No new
// game event is guaranteed when the same game stays open across sleep.
for(const after of [game,other,noProfile,null])for(const powerFirst of [false,true]){
 await select(game)
 assert.equal(plan.ac,82)
 const start=writes.length,oldReads=reads
 powerReady=false;ready=false;generation++
 readiness(false);await settle()
 f.setGame(after)
 if(powerFirst){powerReady=true;supply()}
 else{ready=true;readiness(true)}
 await settle()
 assert.equal(reads,oldReads)
 assert.equal(writes.length,start)
 assert.equal(journal.size,1)
 assert.equal(timers.size,0)
 if(powerFirst){ready=true;readiness(true)}
 else{powerReady=true;supply()}
 await settle()
 assert.equal(plan.ac,after===game?82:after===other?10:54)
 assert.equal(journal.size,after===game||after===other?1:0)
 assert.equal(writes.length-start,after===game?0:1)
 await select(null)
 assert.equal(plan.ac,54)
 assert.equal(journal.size,0)
}
for(const invalid of [null,'90',false,-1,101,0.5,{},[]]){
 await select(game)
 assert.equal(plan.ac,82)
 bad=invalid;change();await settle()
 assert.equal(plan.ac,54)
 bad=undefined
}
await select(game)
fail=true;change();await settle()
assert.equal(plan.ac,54)
fail=false
ui.showBrightness()
await select(null)
const scope=ui.brightnessEditScope()
assert.ok(scope)
ui.brightnessDraft.value=19
ui.cancelBrightnessEdit()
assert.equal(ui.brightnessDraft.value,54)
await select(game)
assert.notEqual(ui.brightnessEditScope(),scope)
await select(null)
await ui.commitBrightness(0)
assert.equal(plan.ac,0)
await select(game)
assert.equal(plan.ac,82)
await select(null)
assert.equal(plan.ac,0)
await select(game)
assert.equal(plan.ac,82)
assert.equal((await boot.readBootDisplay()).brightness,0)
const deferred=await boot.applyBootBrightness(67)
assert.equal(deferred.saved,true)
assert.equal(deferred.applied,false)
assert.equal(plan.ac,82)
assert.equal((await boot.readBootDisplay()).brightness,67)
changeOnConfirm=true
await assert.rejects(boot.applyBootBrightness(48),/电源状态已变化/)
changeOnConfirm=false
assert.equal(plan.dc,31)
side='ac'
assert.equal((await boot.readBootDisplay()).brightness,67)
await select(null)
assert.equal(plan.ac,67)
await Promise.all([select(game),boot.applyBootBrightness(71)])
assert.equal(plan.ac,82)
assert.equal((await boot.readBootDisplay()).brightness,71)
await Promise.all([select(null),boot.applyBootBrightness(34)])
assert.equal(plan.ac,34)
assert.equal(journal.size,0)
assert.equal((await boot.applyBootBrightness(0)).applied,true)
assert.equal(plan.ac,0)
const count=writes.length
const beforeActivation=activations
changeOnConfirm=true
await assert.rejects(boot.applyBootBrightness(42),/电源状态已变化/)
assert.equal(activations,beforeActivation)
assert.equal(plan.dc,31)
side='ac';changeOnConfirm=false
changeOnRead=true
assert.equal((await boot.readBootDisplay()).brightness,null)
assert.equal(side,'dc')
assert.equal((await boot.readBootDisplay()).brightness,null)
assert.equal(side,'ac')
changeOnRead=false
side='dc';changeOnActivate=true
await assert.rejects(boot.applyBootBrightness(31),/电源状态已变化/)
assert.equal(side,'ac')
assert.deepEqual(plan,{ac:42,dc:31})
changeOnActivate=false
await boot.applyBootBrightness(0)
late=()=>{f.setGame(null);change()}
await select(game)
assert.equal(writes.length,count)
journal.set('ymcc.menu.brightness.restore.v1:ac','"bad"')
assert.equal((await boot.readBootDisplay()).brightness,null)
await assert.rejects(boot.applyBootBrightness(90),/恢复记录无效/)
assert.equal(plan.ac,0)
await select(game)
await select(null)
assert.equal(writes.length,count)
assert.equal(timers.size,0)
ui.stop()
console.log('PASS menu brightness',writes)
