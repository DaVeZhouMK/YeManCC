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
let changeOnConfirm=false,changeOnRead=false,changeOnActivate=false,activations=0,peerOnConfirm,peerOnRead
const flip=()=>{side=side==='ac'?'dc':'ac'}
class SettingsPowerSuperseded extends Error {}
const bootRepository={...f.settingsRepository,SettingsPowerSuperseded}
const bootPreferences=evaluate(source('bootModeGlobalPreferences'),{
 './inputConfigHash':evaluate(source('inputConfigHash')),
 './settingsBaseline':evaluate(source('settingsBaseline'),{
  '../../PowerControl/settings-baseline.json':JSON.parse(fs.readFileSync('PowerControl/settings-baseline.json','utf8'))})})
const boot=evaluate(source('bootModePlatform'),{
 './bootDisplayModes':evaluate(source('bootDisplayModes'),{}),
 './brightnessRestore':brightness,'./ipc':{},'./settingsRepository':bootRepository,
 './bootModeGlobalPreferences':bootPreferences,
 './api':{display:{getModes:async()=>({current:'panel',modes:[{id:'panel',width:1920,height:1200,refresh:120,orientation:0}],powerCurrent:()=>true})},
   registry:{read:async(_root,_path,name)=>{const value=plan[name==='ACSettingIndex'?'ac':'dc'];if(changeOnRead)flip();if(replaceOnRead)scheme='other';peerOnRead?.();return value}},
   shell:{run:async()=>{activations++;if(changeOnActivate)flip();afterActivation();return {exitCode:0}}}},
 './yeman':{PW:{YEMAN:'ymcc'},getActiveScheme:async()=>{if(schemeFault)throw Error('scheme read failed');return scheme},detectPowerModeReliable:async()=>side,
   setAcValueIndex:setPlan('ac'),setDcValueIndex:setPlan('dc')},
 './powerLifecycleState':{captureSharedPowerPublicationPermit:()=>({wire:{powerScope:[1,0,0]},current:()=>true}),confirmSharedPowerPublication:async()=>{if(changeOnConfirm)side='dc';peerOnConfirm?.();return true}}
})
let side='ac', change, supply, fail=false, late, bad, rejectWrite=false, generation=1
let publication=1,republishWrite=false,republishProfile=false
const writePublications=[]
let readFault, replaceOnActivation=false
let ready=true,powerReady=true,readiness,reads=0,failActivation=false,afterLevelWrite
const target=evaluate(source('gameCustomProfileTarget'),{'./gamePolicyHysteresis':{gamePolicyKey:g=>g.name}})
const timers=new Set()
function mount(schedule,restore=brightness){
 const api=evaluate(source('menuBrightness'),{
  './brightnessRestore':restore,
  './ipc':{invoke:async(cmd,a)=>{
   assert.equal(cmd,'game.menuLevel')
   assert.equal(a.action,'display.brightness')
   if('value' in a){
    assert.equal(a.source,side)
    assert.equal(a.expected,plan[side])
    writes.push(a.value)
    writePublications.push(a.powerPublicationRevision)
    if(republishWrite){republishWrite=false;publication++}
    if(rejectWrite)return {ok:false}
    plan[side]=a.value
    if(afterLevelWrite){const cb=afterLevelWrite;afterLevelWrite=undefined;cb()}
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
    if(late){const cb=late;late=null;const sampled=cb();if(sampled?.ok)return sampled}
   }
   if(a.rememberGlobalBrightness===true)globalEdits.push(a.value)
   return {ok:true,source:side,value:plan[side],preferenceSaved:a.rememberGlobalBrightness===true}
  }},
  './powerLifecycleState':{captureSharedPowerPublicationPermit:()=>{
   if(!powerReady)return
   const acquired=generation,revision=publication
   return {operationKey:String(acquired),current:()=>powerReady&&generation===acquired&&revision===publication,wire:{powerPublicationRevision:revision}}
  }},
  './powerSource':{onPowerSourceNotification:(_,cb)=>{supply=cb;return ()=>{}}},
  './gamePolicyTarget':{getPolicyGame:()=>f.game,isPolicyGameCurrent:()=>ready,subscribePolicyGameReadiness:cb=>{readiness=cb;return ()=>{}},subscribePolicyGameStatus:cb=>{change=cb;return ()=>{}}},
  './gameCustomProfileTarget':target,'./settingsRepository':{...f.settingsRepository,onSettingsCacheCleared:()=>()=>{}},
  './performanceSchedule':{...schedule,loadGameCustomConfig:async(...args)=>{
   if(fail)throw Error()
   const config=await schedule.loadGameCustomConfig(...args)
   if(republishProfile){republishProfile=false;publication++}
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
// A metadata-only power publication retires the old command without
// necessarily changing game readiness or generating an AC/DC event.
for(const source of ['ac','dc'])for(const phase of ['exit','entry'])for(const stage of ['read','write','timer','external','revoked','profile']){
 if(stage==='profile'&&phase==='exit')continue
 side=source
 const base=plan[side]
 if(phase==='exit')await select(game)
 const goal=phase==='entry'?82:base
 const count=writes.length
 if(stage==='read')late=()=>{publication++}
 if(stage==='profile')republishProfile=true
 if(stage==='write')republishWrite=true
 rejectWrite=['timer','external','revoked'].includes(stage)
 await select(phase==='entry'?game:null)
 rejectWrite=false
 assert.equal(timers.size,1,[source,phase,stage].join('/'))
 const [recover]=timers
 publication++
 if(stage==='external')plan[side]=73
 if(stage==='revoked')generation++
 const prior=writes.length
 recover();await settle()
 const restored=!['external','revoked'].includes(stage)
 assert.equal(writes.length-prior,restored?1:0,stage)
 if(restored){
  assert.equal(writePublications.at(-1),publication)
  assert.equal(plan[side],goal)
  assert.equal(journal.size,phase==='entry'?1:0)
 }
 if(stage==='external')assert.equal(plan[side],73)
 if(stage==='read'||stage==='profile')assert.equal(prior,count)
 assert.equal(timers.size,0)
 await select(null)
 assert.equal(plan[side],base)
 assert.equal(journal.size,0)
}
side='ac'
console.log('PASS brightness metadata publication recovery and stale guards')
for(const source of ['ac','dc'])for(const phase of ['exit','entry'])
for(const fault of ['presence','value','persistent','power','malformed']){
 side=source
 const base=plan[side],key='ymcc.menu.brightness.restore.v1:'+side
 if(phase==='exit')await select(game)
 const get=localStorage.getItem, start=writes.length
 const before=journal.get(key), label=[side,phase,fault].join('/')
 let calls=0
 localStorage.getItem=k=>{
  if(k===key && (++calls===(fault==='value'?2:1)||fault==='persistent'))throw Error('storage read unavailable')
  return get(k)
 }
 try{
  await select(phase==='entry'?game:null)
  assert.equal(writes.length,start,label)
  assert.equal(journal.get(key),before,label)
  assert.equal(timers.size,1,label)
  const [recover]=timers
  if(fault==='power')generation++
  if(fault==='malformed')journal.set(key,'1e-400')
  recover();await settle()
  const success=fault==='presence'||fault==='value'
  assert.equal(writes.length,start+Number(success),label)
  assert.equal(plan[side],(phase==='entry')===success?82:base,label)
  assert.equal(timers.size,0,label)
  if(fault==='malformed'){
   assert.equal(journal.get(key),'1e-400')
   if(before===undefined)journal.delete(key);else journal.set(key,before)
  }
 }finally{localStorage.getItem=get}
 await select(null)
 assert.equal(plan[side],base,label)
 assert.equal(journal.size,0,label)
}
side='ac'
console.log('PASS bounded AC/DC recovery after a journal read exception, without stale or invalid writes')
for(const source of ['ac','dc'])for(const fault of ['once','persistent','readback','peer','external','same-target','power','exit','supply','profile']){
 side=source
 const base=plan[side],key='ymcc.menu.brightness.restore.v1:'+side,label=source+'/'+fault
 const put=localStorage.setItem,get=localStorage.getItem,start=writes.length
 let calls=0,verify=false
 localStorage.setItem=(k,v)=>{
  if(k!==key)return put(k,v)
  if(++calls===1||fault==='persistent'){
   if(fault==='readback'){put(k,v);verify=true;return}
   throw Error('journal unavailable before override')
  }
  put(k,v)
 }
 localStorage.getItem=k=>{
  if(verify&&k===key){verify=false;throw Error('journal confirmation unavailable')}
  return get(k)
 }
 try{
  await select(game)
  assert.equal(writes.length,start,label)
  assert.equal(timers.size,1,label)
  const [recover]=timers
  if(fault==='peer')journal.set(key,'66')
  if(fault==='external'||fault==='same-target')plan[side]=fault==='external'?72:82
  if(fault==='power')generation++
  if(fault==='exit')await select(null)
  if(fault==='supply')flip()
  if(fault==='profile')bad=64
  recover();await settle()
  const success=fault==='once'||fault==='readback'
  assert.deepEqual(writes.slice(start),success?[82]:[],label)
  assert.equal(journal.get(key),success?String(base):fault==='peer'?'66':undefined,label)
  assert.equal(timers.size,0,label)
 }finally{localStorage.setItem=put;localStorage.getItem=get;side=source;bad=undefined}
 if(fault==='peer')journal.delete(key)
 if(fault==='external'||fault==='same-target')plan[side]=base
 await select(null)
 assert.equal(plan[side],base,label)
 assert.equal(journal.size,0,label)
}
side='ac'
console.log('PASS bounded AC/DC journal creation recovery with fresh plan and profile checks')
// A boot brightness operation can hold the same serialization queue after
// the retry timer fires. Never rebind an old retry to another target.
for(const source of ['ac','dc'])for(const phase of ['entry','exit'])for(const fault of ['read','write'])
for(const boundary of ['power','settings','target','metadata','same']){
 side=source
 const base=plan[side],label=[source,phase,fault,boundary].join('/')
 if(phase==='exit')await select(game)
 if(fault==='read')readFault='timeout'
 else rejectWrite=true
 await select(phase==='entry'?game:null)
 readFault=undefined;rejectWrite=false
 assert.equal(timers.size,1,label)
 const [fire]=timers
 let release
 const held=brightness.serializeBrightness(()=>new Promise(resolve=>{release=resolve}))
 await new Promise(resolve=>setImmediate(resolve))
 const before=writes.length,beforeReads=reads
 fire()
 assert.equal(ui.brightnessBusy.value,true,label)
 if(boundary==='power')generation++
 if(boundary==='settings')ports.generation++
 if(boundary==='target')f.setGame(phase==='entry'?{...game,processCreated:'another-birth'}:other)
 if(boundary==='metadata')publication++
 release();await held;await settle()
 const allowed=boundary==='metadata'||boundary==='same'||(phase==='exit'&&boundary==='settings')
 assert.deepEqual(writes.slice(before),allowed?[phase==='exit'?base:82]:[],label)
 assert.equal(reads-beforeReads,allowed?1:0,label)
 if(allowed)assert.equal(writePublications.at(-1),publication,label)
 assert.equal(timers.size,0,label)
 await select(null)
 assert.equal(plan[side],base,label)
 assert.equal(journal.size,0,label)
}
side='ac'
console.log('PASS queued automatic brightness retries retain target and power across boot writes')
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
 if(reason==='source')brightness.clearRestoreBrightness('dc',26)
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
for(const source of ['ac','dc'])for(const conflict of ['new-base','changed-plan','removed','invalid']){
 side=source
 const key='ymcc.menu.brightness.restore.v1:'+source
 const base=plan[side],edits=globalEdits.length
 await select(game)
 assert.equal(plan[side],82)
 const replacement=conflict==='removed'?undefined:conflict==='invalid'?'"bad"':'67'
 afterLevelWrite=()=>replacement===undefined?journal.delete(key):journal.set(key,replacement)
 await select(null)
 assert.equal(journal.get(key),replacement,source+' late exit erased '+conflict)
 assert.equal(plan[side],base)
 const retryable=conflict==='new-base'||conflict==='changed-plan'
 assert.equal(timers.size,Number(retryable))
 if(conflict==='changed-plan')plan[side]=23
 const [again]=timers
 again?.();await settle()
 assert.equal(timers.size,0)
 assert.equal(plan[side],conflict==='new-base'?67:conflict==='changed-plan'?23:base)
 assert.equal(journal.get(key),conflict==='new-base'?undefined:replacement)
 assert.equal(globalEdits.length,edits)
 journal.delete(key);plan[side]=base
}
side='ac'
console.log('PASS AC/DC late restore cannot erase a newer journal or replay over a changed plan')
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
await ui.refreshBrightness()
const priorWrites=writes.length
late=()=>{publication++}
await ui.commitBrightness(19);await settle()
assert.equal(writes.length,priorWrites)
assert.equal(timers.size,0,'a retired slider edit must never schedule a replay')
assert.equal(plan.ac,54)
await ui.refreshBrightness()
console.log('PASS retired brightness slider never replays on metadata update')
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
// A cached boot owner is not proof that this mode still owns the exit journal.
const {compileSettingsConsumer,createSettingsFixture}=await import('./fixtures/settings_baseline.mjs')
const code=await compileSettingsConsumer(process.cwd())
const priorLoad=bootRepository.loadSettings
try{
 for(const mode of ['global','xbox','steam','xbox-steam']){
  const initial=await createSettingsFixture(code).repo.loadSettings({requireReady:true})
  initial.extensions.bootModes={schema:1,current:mode,boot:mode,revision:7,global:{display:{brightness:64}}}
  const store=createSettingsFixture(code,initial)
  const saved=await store.repo.loadSettings({requireReady:true})
  const request={origin:'boot-mode',bootContext:{input:saved.input,extensions:bootPreferences.projectBootPreferenceExtensions(saved.extensions)}}
  bootRepository.loadSettings=store.repo.loadSettings
  store.state.readFailure=true
  await assert.rejects(boot.applyBootBrightness(64,request),/fixture sharing\/read error/)
  assert.equal(store.repo.getSettingsRecoveryState().source,'cache')
  assert.deepEqual([...journal],originalJournal)
  assert.equal(plan.ac,82)
  store.state.readFailure=false
  peerOnConfirm=()=>{store.state.readFailure=true}
  try{await assert.rejects(boot.applyBootBrightness(64,request),/fixture sharing\/read error/)}
  finally{peerOnConfirm=undefined}
  assert.deepEqual([...journal],originalJournal)
  assert.equal(plan.ac,82)
  store.state.readFailure=false
  assert.equal((await boot.applyBootBrightness(64,request)).applied,false)
  assert.equal((await boot.readBootDisplay()).brightness,64)
  assert.equal(plan.ac,82)
  brightness.saveRestoreBrightness('ac',0)
 }
}finally{bootRepository.loadSettings=priorLoad}
console.log('PASS all four boot owners reject cached settings before replacing the brightness journal')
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
for(const bank of ['ac','dc']){
 side=bank
 const key='ymcc.menu.brightness.restore.v1:'+bank
 const original=plan[bank],count=activations
 for(const next of ['67','0',undefined,'"invalid"','{']){
  journal.set(key,'44')
  peerOnConfirm=()=>next===undefined?journal.delete(key):journal.set(key,next)
  await assert.rejects(boot.applyBootBrightness(72),/恢复记录/,bank+' stale boot brightness accepted')
  assert.equal(journal.get(key),next)
  assert.equal(plan[bank],original)
  assert.equal(activations,count)
  peerOnConfirm=undefined;journal.delete(key)
 }
 const other='ymcc.menu.brightness.restore.v1:'+(bank==='ac'?'dc':'ac')
 journal.set(key,'44')
 peerOnConfirm=()=>journal.set(other,'0')
 assert.equal((await boot.applyBootBrightness(72)).applied,false)
 assert.equal(journal.get(key),'72')
 assert.equal(journal.get(other),'0')
 peerOnConfirm=undefined;journal.delete(other);journal.delete(key)
 peerOnConfirm=()=>journal.set(key,'67')
 await assert.rejects(boot.applyBootBrightness(73),/恢复记录/)
 assert.equal(journal.get(key),'67')
 assert.equal(activations,count)
 peerOnConfirm=undefined;journal.delete(key);plan[bank]=original
 for(const next of ['67','0','"invalid"','{']){
  plan[bank]=82
  peerOnRead=()=>journal.set(key,next)
  const captured=await boot.readBootDisplay()
  assert.equal(captured.brightness,next==='67'||next==='0'?Number(next):null,bank+' captured transient game level')
  assert.equal(plan[bank],82)
  peerOnRead=undefined;journal.delete(key);plan[bank]=original
 }
}
side='ac'
console.log('PASS boot reads and deferred writes respect concurrent AC/DC journal updates')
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
 afterActivation=()=>{plan[side]='1e-400'}
 const malformed=await boot.applyBootBrightness(0)
 assert.equal(malformed.applied,false,'malformed final level must not confirm black screen')
 assert.equal(malformed.saved,false)
 assert.equal((await boot.readBootDisplay()).brightness,null)
 assert.equal(activations,initial+3,'do not reclaim a newer plan or level')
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
// A corrupt number can round to an in-range integer during JSON decoding.
for(const bank of ['ac','dc']){
 side=bank
 const key='ymcc.menu.brightness.restore.v1:'+bank,base=plan[bank]
 for(const raw of ['1e-400','-1e-400','99.9999999999999999999','100.000000000000001','0.00000000000000000001','01','"0"']){
  journal.set(key,raw)
  const start=writes.length
  await select(null)
  assert.equal(writes.length,start,bank+' malformed brightness must not write: '+raw)
  assert.equal(plan[bank],base)
  assert.equal(journal.get(key),raw)
  assert.equal((await boot.readBootDisplay()).brightness,null)
  await assert.rejects(boot.applyBootBrightness(90),/恢复记录无效/)
  assert.equal(journal.get(key),raw)
 }
 for(const valid of ['0',' 42\n','100']){
  journal.set(key,valid)
  assert.equal(brightness.restoreBrightness(bank),Number(valid))
 }
 journal.delete(key)
}
side='ac'
console.log('PASS AC/DC malformed numeric recovery cannot round into a brightness command')
ui.stop()
assert.deepEqual(globalEdits,[0],'only the explicit global slider edit owns a boot preference')
console.log('PASS menu brightness',writes)

journal.clear()
ui=mount(schedule)
ui.showBrightness()
await settle()
for(const bank of ['ac','dc']){
 side=bank
 const key='ymcc.menu.brightness.restore.v1:'+bank,base=plan[bank]
 for(const failAt of [1,2]){
  await ui.refreshBrightness()
  const count=writes.length,edits=globalEdits.length,get=localStorage.getItem
  let calls=0
  localStorage.getItem=k=>{
   if(k===key&&++calls===failAt)throw Error('storage unavailable during slider edit')
   return get(k)
  }
  try{
   await ui.commitBrightness(19);await settle()
   assert.equal(calls,failAt)
   assert.equal(writes.length,count)
   assert.equal(globalEdits.length,edits)
   assert.equal(timers.size,0,'never replay slider after storage recovery')
   assert.equal(ui.brightnessView.value,undefined)
  }finally{localStorage.getItem=get}
 }
 for(const phase of ['opened','reading','after-write']){
  await ui.refreshBrightness()
  const count=writes.length,edits=globalEdits.length
  const remember=()=>journal.set(key,'0')
  if(phase==='opened')remember()
  if(phase==='reading')late=remember
  if(phase==='after-write')afterLevelWrite=remember
  await ui.commitBrightness(19);await settle()
  assert.equal(journal.get(key),'0',bank+' '+phase+' stale global edit consumed the new restore record')
  assert.equal(writes.length-count,Number(phase==='after-write'),bank+' '+phase+' wrote through the new override')
  assert.equal(globalEdits.length-edits,Number(phase==='after-write'))
  assert.equal(ui.brightnessView.value,undefined,'stale slider confirmed')
  assert.equal(timers.size,0)
  journal.delete(key);plan[bank]=base
 }
 const other='ymcc.menu.brightness.restore.v1:'+(bank==='ac'?'dc':'ac')
 await ui.refreshBrightness()
 journal.set(other,'0')
 await ui.commitBrightness(19);await settle()
 assert.equal(plan[bank],19)
 assert.equal(journal.get(other),'0')
 journal.delete(other);plan[bank]=base
}
side='ac'
console.log('PASS global brightness edits cannot consume a peer recovery record')
ui.stop()
assert.deepEqual(globalEdits,[0,19,19,19,19],'only submitted edits can reach the preference writer')
ui=mount(schedule)
for(const bank of ['ac','dc']){
 side=bank
 const key='ymcc.menu.brightness.restore.v1:'+bank
 const base=bank==='ac'?0:31
 plan[bank]=82
 journal.set(key,String(base))
 const count=writes.length
 late=()=>{
  // A peer finished restoring after Native sampled the game brightness.
  journal.delete(key)
  plan[bank]=base
  return {ok:true,source:bank,value:82}
 }
 await select(game)
 assert.equal(journal.has(key),false,bank+' old plan sample revived a consumed journal')
 assert.equal(writes.length,count)
 assert.equal(timers.size,1)
 const [retry]=timers
 retry();await settle()
 assert.equal(plan[bank],82)
 assert.equal(journal.get(key),String(base))
 await select(null)
 assert.equal(plan[bank],base)
 assert.equal(journal.size,0)
 assert.deepEqual(writes.slice(count),[82,base])
}
ui.stop()
console.log('PASS late plan reads never resurrect a consumed recovery journal')

// A successful restore must not leave a stale record to overwrite the next global edit.
const remove=localStorage.removeItem,storeValue=localStorage.setItem
ui=mount(schedule)
for(const bank of ['ac','dc'])for(const fault of ['throw','ignored','late-error','persistent','peer','peer-marker','ignored-marker']){
 side=bank
 const key='ymcc.menu.brightness.restore.v1:'+bank,base=bank==='ac'?0:31
 plan[bank]=base
 await select(game)
 assert.equal(plan[bank],82)
 const before=writes.length
 let attempts=0
 localStorage.removeItem=k=>{
  assert.equal(k,key)
  ++attempts
  if(fault==='persistent'||fault.endsWith('-marker'))return
  if(attempts===1){
   if(fault==='ignored')return
   if(fault==='late-error')remove(k)
   if(fault==='peer')journal.set(k,'67')
   throw Error('fixture storage interrupted')
  }
  remove(k)
 }
 if(fault==='persistent')localStorage.setItem=()=>{throw Error('fixture storage read-only')}
 if(fault==='peer-marker')localStorage.setItem=k=>journal.set(k,'67')
 if(fault==='ignored-marker')localStorage.setItem=()=>{}
 try{await select(null)}finally{localStorage.removeItem=remove;localStorage.setItem=storeValue}
 assert.equal(plan[bank],base)
 assert.deepEqual(writes.slice(before),[base],'cleanup must never replay hardware')
 if(fault==='peer'||fault==='peer-marker'){
  assert.equal(journal.get(key),'67')
  assert.equal(timers.size,1)
  const [again]=timers;again();await settle()
  assert.equal(plan[bank],67)
 }else if(fault==='persistent'||fault==='ignored-marker'){
  assert.equal(journal.get(key),String(base))
  assert.equal(ui.brightnessView.value,undefined)
  assert.equal((await boot.readBootDisplay()).brightness,null)
  await assert.rejects(boot.applyBootBrightness(67),/恢复记录尚未清除/)
  plan[bank]=47
  await select(null)
  assert.equal(plan[bank],47,'unconfirmed cleanup replayed a completed restore')
  assert.deepEqual(writes.slice(before),[base])
 }else{
  plan[bank]=47
  await select(null)
  assert.equal(plan[bank],47,'retired journal overwrote the next global edit')
  assert.equal(journal.has(key),false)
 }
 assert.equal(attempts,['peer','late-error'].includes(fault)?1:2,fault)
 assert.equal(timers.size,0)
 assert.equal(journal.size,0)
}
ui.stop()
console.log('PASS AC/DC journal cleanup confirms removal and never deletes a newer global value')

for(const bank of ['ac','dc']){
 side=bank
 const base=bank==='ac'?0:31
 plan[bank]=base
 ui=mount(schedule)
 await select(game)
 assert.equal(plan[bank],82)
 localStorage.removeItem=()=>{throw Error('fixture removal unavailable')}
 try{await select(null)}finally{localStorage.removeItem=remove}
 assert.equal(plan[bank],base)
 ui.stop()
 plan[bank]=47
 const count=writes.length
 const fresh=evaluate(source('brightnessRestore'),{},{localStorage})
 ui=mount(schedule,fresh)
 await select(null)
 assert.equal(plan[bank],47,'reloaded renderer replayed a retired brightness')
 assert.equal(writes.length,count)
 assert.equal(fresh.restoreBrightness(bank),undefined)
 assert.equal(fresh.brightnessRecoveryPresence()[bank],false)
 await select(game)
 assert.equal(plan[bank],82)
 await select(null)
 assert.equal(plan[bank],47)
 assert.equal(journal.size,0)
 ui.stop()
}
console.log('PASS AC/DC completed restoration survives reload when deletion alone fails')

// No standalone files yet: a failed unified read may return its display cache.
// Use the actual repository (including its recovery state), not a throwing stub.
{
 const {compileSettingsConsumer,createSettingsFixture}=await import('./fixtures/settings_baseline.mjs')
 const compiled=await compileSettingsConsumer(process.cwd())
 const defaults=JSON.parse(fs.readFileSync('PowerControl/settings-defaults-v1.json','utf8'))
 const legacy=value=>({...defaults,gameCustom:{version:1,entries:{'game.exe':{enabled:true,menuBrightness:value}},rtss:{}}})
 for(const warm of [true,false]){
  const store=createSettingsFixture(compiled,legacy(82))
  if(warm)await store.repo.loadSettings({requireReady:true})
  store.seed(store.state.file,legacy(31))
  store.state.readFailure=true
  const owner=createPerformanceMemoryFixture({dedicated:true,ports:{customDocuments:[],generation:1}})
  owner.settingsRepository.readSettingsSection=store.repo.readSettingsSection
  owner.settingsRepository.replaceSettingsSection=store.repo.replaceSettingsSection
  const consumer=owner.newSchedule(),original=store.text()
  ui=mount(consumer)
  const base=plan[side],start=writes.length
  await select(game)
  assert.equal(store.repo.getSettingsRecoveryState().reason,'read-failed')
  assert.equal(plan[side],base,'unconfirmed legacy game preference must not override global brightness')
  assert.equal(writes.length,start)
  assert.equal(journal.size,0)
  await assert.rejects(consumer.loadGameCustomConfig('ensure',{requireReady:true}))
  await assert.rejects(consumer.setGameCustomAutoMemory(true,1))
  assert(!owner.effects.includes('file-save')&&!owner.effects.includes('settings-save'))
  assert.equal(store.text(),original)
  assert.equal(timers.size,1)
  store.state.readFailure=false
  const [recover]=timers
  recover();await settle()
  assert.equal(plan[side],31,'retry must read the current game preference, not the cached one')
  await select(null)
  assert.equal(plan[side],base)
  assert.deepEqual(writes.slice(start),[31,base])
  assert.equal(journal.size,0)
  ui.stop()
  assert.equal(store.text(),original,'a read-only retry must not migrate')
  assert(!owner.effects.includes('file-save'))
  if(warm)await consumer.loadGameCustomConfig('ensure',{requireReady:true})
  else await consumer.setGameCustomAutoMemory(true,1)
  assert.deepEqual(Object.keys(store.document().gameCustom.entries),[])
  store.state.readFailure=true
  const migrated=await owner.newSchedule().loadGameCustomConfig('read-only',{requireReady:true})
  assert.equal(migrated.entries['game.exe'].menuBrightness,31)
  if(!warm)assert.equal(migrated.autoMemory,true)
 }
 console.log('PASS failed legacy settings read cannot arm game brightness or create a stale standalone profile')
}
