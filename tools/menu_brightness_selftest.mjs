import assert from 'node:assert/strict'
import fs from 'node:fs'
import {createPerformanceMemoryFixture,evaluatePerformanceModule as evaluate} from './fixtures/performance_memory_fixture.mjs'
const source=name=>fs.readFileSync('src/bridge/'+name+'.ts','utf8')
const ports={generation:1}
const f=createPerformanceMemoryFixture({dedicated:true,ports})
const game=f.game, plan={ac:54,dc:31}, journal=new Map(), writes=[],globalEdits=[]
const localStorage={getItem:k=>journal.get(k)??null,setItem:(k,v)=>journal.set(k,v),removeItem:k=>journal.delete(k)}
const brightness=evaluate(source('brightnessRestore'),{},{localStorage})
const setPlan=key=>async(_group,_field,value)=>{plan[key]=Number(value);return {exitCode:0}}
let scheme='ymcc',schemeFault=false,replaceOnRead=false,afterActivation=()=>{}
let changeOnConfirm=false,changeOnRead=false,changeOnActivate=false,activations=0
const flip=()=>{side=side==='ac'?'dc':'ac'}
class SettingsPowerSuperseded extends Error {}
const boot=evaluate(source('bootModePlatform'),{
 './brightnessRestore':brightness,'./ipc':{},'./settingsRepository':{...f.settingsRepository,SettingsPowerSuperseded},
 './bootModeGlobalPreferences':{captureBootPreferenceWrite:o=>o},
 './api':{display:{getModes:async()=>({current:'panel',modes:[{id:'panel',width:1920,height:1200,refresh:120}],powerCurrent:()=>true})},
   registry:{read:async(_root,_path,name)=>{const value=plan[name==='ACSettingIndex'?'ac':'dc'];if(changeOnRead)flip();if(replaceOnRead)scheme='other';return value}},
   shell:{run:async()=>{activations++;if(changeOnActivate)flip();afterActivation();return {exitCode:0}}}},
 './yeman':{PW:{YEMAN:'ymcc'},getActiveScheme:async()=>{if(schemeFault)throw Error('scheme read failed');return scheme},detectPowerModeReliable:async()=>side,
   setAcValueIndex:setPlan('ac'),setDcValueIndex:setPlan('dc')},
 './powerLifecycleState':{captureSharedPowerPublicationPermit:()=>({wire:{powerScope:[1,0,0]},current:()=>true}),confirmSharedPowerPublication:async()=>{if(changeOnConfirm)side='dc';return true}}
})
let side='ac', change, supply, fail=false, late, bad, rejectWrite=false, generation=1
let readFault, replaceOnActivation=false
let ready=true,powerReady=true,readiness,reads=0,failActivation=false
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
    if(replaceOnActivation){
     plan[side]=73
     return {ok:false,saved:false,source:side,value:73}
    }
    if(failActivation)return {ok:false,saved:true,source:side,value:a.value}
   }else{
    reads++
    if(readFault==='timeout')throw Error('timeout')
    if(readFault==='unavailable')return {ok:false}
    if(readFault==='invalid')return {ok:true,source:side,value:101}
    if(late){const cb=late;late=null;cb()}
   }
   if(a.rememberGlobalBrightness===true)globalEdits.push(a.value)
   return {ok:true,source:side,value:plan[side],preferenceSaved:a.rememberGlobalBrightness===true}
  }},
  './powerLifecycleState':{captureSharedPowerPublicationPermit:()=>{
   if(!powerReady)return
   const acquired=generation
   return {operationKey:String(acquired),current:()=>powerReady&&generation===acquired,wire:{}}
  }},
  './powerSource':{onPowerSourceNotification:(_,cb)=>{supply=cb;return ()=>{}}},
  './gamePolicyTarget':{getPolicyGame:()=>f.game,isPolicyGameCurrent:()=>ready,subscribePolicyGameReadiness:cb=>{readiness=cb;return ()=>{}},subscribePolicyGameStatus:cb=>{change=cb;return ()=>{}}},
  './gameCustomProfileTarget':target,'./settingsRepository':{...f.settingsRepository,onSettingsCacheCleared:()=>()=>{}},
  './performanceSchedule':{...schedule,loadGameCustomConfig:async(...args)=>{
   if(fail)throw Error()
   const config=await schedule.loadGameCustomConfig(...args)
   if(bad!==undefined)config.entries['game.exe'].menuBrightness=bad
   return config
  }}
 },{setTimeout:(cb,ms)=>{
  assert.equal(ms,1000)
  const fire=()=>{timers.delete(fire);cb()}
  timers.add(fire);return fire
 },clearTimeout:cb=>timers.delete(cb)})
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
// The renderer can disappear after the plan was saved, before activation
// was confirmed. A new instance has only the recovery journal and live plan.
for(const source of ['ac','dc'])for(const next of ['same','other','exit','changed-global','invalid']){
 side=source
 const base=plan[side]
 failActivation=true
 await select(game)
 assert.equal(timers.size,1)
 const [retired]=timers
 assert.equal(plan[side],82)
 ui.stop()
 assert.equal(timers.size,0)
 failActivation=false
 if(next==='changed-global')assert.equal((await boot.applyBootBrightness(0)).applied,false)
 if(next==='invalid')readFault='invalid'
 const before=writes.length
 ui=mount(f.newSchedule())
 retired();await settle()
 assert.equal(writes.length,before)
 await select(next==='exit'?null:next==='other'?other:game)
 if(next==='invalid'){
  assert.equal(writes.length,before)
  assert.equal(timers.size,0)
  readFault=undefined
  await ui.refreshBrightness()
 }
 const expected=next==='exit'?base:next==='other'?10:82
 assert.deepEqual(writes.slice(before),[expected],source+' renderer restart '+next)
 await ui.refreshBrightness()
 assert.equal(writes.length,before+1,'confirmed plan must not replay')
 await select(null)
 assert.equal(plan[side],next==='changed-global'?0:base)
 assert.equal(journal.size,0)
 plan[side]=base
}
side='ac'
ui.stop()
ui=mount(schedule)
const noProfile={...game,name:'plain.exe',pid:44,processCreated:'created-44'}
// First read can race the power plan becoming available after wake.
for(const fault of ['timeout','unavailable','invalid','still-unavailable','exit','power']){
 const count=writes.length
 readFault=['timeout','invalid'].includes(fault)?fault:'unavailable'
 await select(game)
 assert.equal(writes.length,count)
 assert.equal(journal.size,0)
 assert.equal(timers.size,fault==='invalid'?0:1,fault)
 const [retryRead]=timers
 if(fault!=='still-unavailable')readFault=undefined
 if(fault==='exit')await select(null)
 if(fault==='power')generation++
 retryRead?.();await settle()
 const recovered=['timeout','unavailable'].includes(fault)
 assert.equal(plan.ac,recovered?82:54,fault)
 assert.equal(writes.length-count,recovered?1:0,fault)
 assert.equal(timers.size,0)
 readFault=undefined
 await select(null)
 assert.equal(plan.ac,54)
 assert.equal(journal.size,0)
}
for(const fault of ['activation','write']){
 const start=writes.length
 failActivation=fault==='activation';rejectWrite=fault==='write'
 await select(game)
 assert.equal(plan.ac,failActivation?82:54)
 assert.equal(journal.size,1)
 assert.equal(timers.size,1,fault)
 failActivation=rejectWrite=false
 const [recover]=timers
 recover();await settle()
 assert.deepEqual(writes.slice(start),[82,82])
 assert.equal(timers.size,0)
 await select(null)
 assert.equal(plan.ac,54)
 assert.equal(journal.size,0)
}
// The plan can contain the target even though Windows rejected its activation.
// A menu refresh or a power notification retires the scheduled retry.
for(const event of ['open','power','switch','exit','new-global','invalid']){
 const start=writes.length
 failActivation=true
 await select(game)
 assert.equal(plan.ac,82)
 assert.equal(timers.size,1)
 const [obsolete]=timers
 failActivation=false
 if(event==='new-global')assert.equal((await boot.applyBootBrightness(63)).applied,false)
 if(event==='invalid')readFault='invalid'
 if(event==='open'){
  const close=ui.showBrightness()
  await settle();close()
 }else if(event==='exit')await select(null)
 else if(event==='switch'){
  side='dc';supply();await settle()
  assert.equal(plan.dc,82)
  side='ac';supply();await settle()
 }else{
  generation++;supply();await settle()
 }
 obsolete();await settle()
 if(event==='invalid'){
  assert.deepEqual(writes.slice(start),[82])
  readFault=undefined
  await ui.refreshBrightness()
 }
 assert.deepEqual(writes.slice(start),event==='exit'?[82,54]:event==='switch'?[82,82,82]:[82,82],event)
 assert.equal(timers.size,0)
 const settledCount=writes.length
 await ui.refreshBrightness()
 assert.equal(writes.length,settledCount,'already confirmed: '+event)
 await select(null)
 if(event==='switch'){side='dc';supply();await settle();side='ac';supply();await settle()}
 assert.equal(plan.ac,event==='new-global'?63:54)
 assert.equal(plan.dc,31)
 assert.equal(journal.size,0)
 plan.ac=54
}
// The same confirmation gap can occur on exit, before another game asks for
// exactly the just-saved global value.
await select(game)
failActivation=true
await select(null)
assert.equal(timers.size,1)
failActivation=false
bad=54
const restoreCount=writes.length
await select(game)
assert.deepEqual(writes.slice(restoreCount),[54],'unconfirmed exit followed by matching game')
assert.equal(timers.size,0)
bad=undefined
await select(null)
assert.equal(journal.size,0)
for(const reason of ['power','source','game','external','journal','profile','failed-again']){
 rejectWrite=true
 await select(game)
 const [recover]=timers
 assert.equal(timers.size,1)
 rejectWrite=reason==='failed-again'
 const count=writes.length
 if(reason==='power')generation++
 if(reason==='source')side='dc'
 if(reason==='game')f.setGame(other)
 if(reason==='external')plan.ac=74
 if(reason==='journal')brightness.saveRestoreBrightness('ac',65)
 if(reason==='profile')bad=28
 recover();await settle()
 assert.equal(writes.length-count,reason==='failed-again'?1:0,reason)
 assert.equal(timers.size,0)
 assert.equal(plan.ac,reason==='external'?74:54)
 assert.equal(plan.dc,31)
 rejectWrite=false;side='ac';bad=undefined
 await select(null)
 assert.equal(plan.ac,reason==='journal'?65:54)
 assert.equal(journal.size,0)
 plan.ac=54
}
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
for(const source of ['ac','dc'])for(const phase of ['enter','exit']){
 side=source
 const original=plan[side]
 if(phase==='exit')await select(game)
 replaceOnActivation=true
 await select(phase==='enter'?game:null)
 replaceOnActivation=false
 assert.equal(plan[side],73)
 assert.equal(brightness.restoreBrightness(side),original)
 assert.equal(ui.brightnessView.value,undefined)
 assert.equal(timers.size,1)
 const before=writes.length
 const [retryChanged]=timers
 retryChanged();await settle()
 assert.equal(writes.length,before,'retry overwrote the external brightness')
 assert.equal(brightness.restoreBrightness(side),original)
 assert.equal((await boot.readBootDisplay()).brightness,original)
 assert.equal(timers.size,0)
 await select(null)
 assert.equal(plan[side],original)
 assert.equal(journal.size,0)
}
side='ac'
for(const reason of ['external','source','journal','activation']){
 await select(game)
 failActivation=reason==='activation'
 rejectWrite=!failActivation
 await select(null)
 const [recover]=timers
 const before=writes.length
 failActivation=rejectWrite=false
 if(reason==='external')plan.ac=66
 if(reason==='journal')brightness.saveRestoreBrightness('ac',65)
 if(reason==='source'){side='dc';brightness.saveRestoreBrightness('dc',26)}
 recover();await settle()
 assert.equal(writes.length-before,reason==='activation'?1:0,reason)
 assert.equal(plan.ac,reason==='external'?66:reason==='activation'?54:82)
 assert.equal(plan.dc,31)
 assert.equal(timers.size,0)
 side='ac'
 brightness.clearRestoreBrightness('dc')
 await select(null)
 assert.equal(plan.ac,reason==='journal'?65:54)
 plan.ac=54
 assert.equal(journal.size,0)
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
// A transient profile read must not strand a hidden menu on global brightness.
for(const source of ['ac','dc'])for(const prior of [false,true])for(const outcome of ['ready','unavailable','exit','power','invalid']){
 side=source
 const base=plan[side]
 if(prior)await select(game)
 fail=true
 await select(game)
 assert.equal(plan[side],base)
 assert.equal(journal.size,0)
 assert.equal(timers.size,1,source+' profile retry '+prior+' '+outcome)
 const [retryProfile]=timers
 const start=writes.length
 fail=outcome==='unavailable'
 if(outcome==='exit')await select(null)
 if(outcome==='power')generation++
 if(outcome==='invalid')bad='82'
 retryProfile();await settle()
 assert.deepEqual(writes.slice(start),outcome==='ready'?[82]:[],outcome)
 assert.equal(timers.size,0)
 fail=false;bad=undefined
 await select(null)
 assert.equal(plan[side],base)
 assert.equal(journal.size,0)
}
side='ac'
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
// The AC/DC journal belongs to the plan. Reset must block a stale user
// edit without stranding an already owed game-exit restoration.
await select(game)
assert.equal(plan.ac,82)
const beforeExitEdits=globalEdits.length
late=()=>{ports.generation++}
await select(null)
assert.equal(plan.ac,54,'reset during exit stranded dedicated brightness')
assert.equal(journal.size,0)
assert.equal(globalEdits.length,beforeExitEdits)
console.log('PASS exit restoration survives settings reset')
for(const phase of ['opened','reading','queued']){
 const count=writes.length, edits=globalEdits.length
 const priorScope=ui.brightnessEditScope()
 assert.ok(priorScope)
 if(phase==='opened')ports.generation++
 if(phase==='reading')late=()=>{ports.generation++}
 const staleScope=ui.brightnessEditScope()
 const pending=ui.commitBrightness(19)
 if(phase==='queued')ports.generation++
 await pending;await settle()
 assert.equal(writes.length,count,phase+' global brightness crossed settings generation: '+JSON.stringify(globalEdits.slice(edits)))
 assert.equal(globalEdits.length,edits)
 assert.equal(plan.ac,54)
 if(phase==='opened')assert.equal(staleScope,undefined)
 await ui.refreshBrightness();await settle()
 assert.ok(ui.brightnessEditScope())
 assert.notEqual(ui.brightnessEditScope(),priorScope)
 console.log('PASS global brightness reset fence '+phase)
}
const scope=ui.brightnessEditScope()
assert.ok(scope)
ui.brightnessDraft.value=19
ui.cancelBrightnessEdit()
assert.equal(ui.brightnessDraft.value,54)
await select(game)
assert.notEqual(ui.brightnessEditScope(),scope)
await select(null)
await ui.commitBrightness(0)
assert.equal(ui.brightnessView.value.value,0)
assert.equal(plan.ac,0)
await select(game)
assert.equal(plan.ac,82)
await select(null)
assert.equal(plan.ac,0)
await select(game)
assert.equal(plan.ac,82)
assert.equal((await boot.readBootDisplay()).brightness,0)
// A damaged mode must not replace the global value held for game exit.
const originalJournal=[...journal]
await assert.rejects(boot.applyBootBrightness(0.1),/亮度范围无效/)
assert.deepEqual([...journal],originalJournal)
assert.equal(plan.ac,82)
const deferred=await boot.applyBootBrightness(67)
assert.equal(deferred.saved,true)
assert.equal(deferred.applied,false)
assert.equal(plan.ac,82)
assert.equal((await boot.readBootDisplay()).brightness,67)
changeOnConfirm=true
await assert.rejects(boot.applyBootBrightness(48),{name:"Error",message:/电源状态已变化/,constructor:SettingsPowerSuperseded})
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
// Scheme selection can change independently of AC/DC and the power generation.
replaceOnRead=true
assert.equal((await boot.readBootDisplay()).brightness,null,'inactive plan captured as current')
replaceOnRead=false;scheme='ymcc'
schemeFault=true
const partial=await boot.readBootDisplay()
assert.deepEqual([partial.brightness,partial.resolution,partial.hz],[null,'1920x1200','120'])
schemeFault=false
for(const bank of ['ac','dc']){
 side=bank
 const prior=plan[side]
 const initial=activations
 afterActivation=()=>{scheme='other'}
 const inactive=await boot.applyBootBrightness(53)
 assert.equal(inactive.applied,false,'activation succeeded but the plan is no longer active')
 assert.equal(inactive.saved,true)
 scheme='ymcc'
 afterActivation=()=>{plan[side]=37}
 const changed=await boot.applyBootBrightness(64)
 assert.equal(changed.applied,false,'later brightness must not be reported as our target')
 assert.equal(plan[side],37)
 assert.equal(activations,initial+2,'do not reclaim a newer plan or level')
 afterActivation=()=>{}
 plan[side]=prior
}
side='ac'
const count=writes.length
const beforeActivation=activations
changeOnConfirm=true
await assert.rejects(boot.applyBootBrightness(42),{name:"Error",message:/电源状态已变化/,constructor:SettingsPowerSuperseded})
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
await assert.rejects(boot.applyBootBrightness(31),{name:"Error",message:/电源状态已变化/,constructor:SettingsPowerSuperseded})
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
assert.deepEqual(globalEdits,[0],'only the explicit global slider edit owns a boot preference')
console.log('PASS menu brightness',writes)
