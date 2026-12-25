// Pass the isolated stdin fixture built by menu_brightness_preference_selftest.py.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
import {runtimeBundle} from './boot_modes_fixture/harness.mjs'
import {evaluatePerformanceModule as evaluate} from './fixtures/performance_memory_fixture.mjs'

import {compileSettingsConsumer,createSettingsFixture} from './fixtures/settings_baseline.mjs'

const repository=await compileSettingsConsumer(process.cwd())
const native=process.argv[2]
const source=name=>fs.readFileSync('src/bridge/'+name+'.ts','utf8')
globalThis.window=new EventTarget()
globalThis.localStorage={getItem:()=>null}
const runtime=()=>runtimeBundle(undefined,{inMemory:true,reuseCompiled:true})
const seed=await runtime()
const initial=seed.model.createBootModeDocument(await seed.boot.captureBootModeSnapshot())
initial.global.display.brightness=42
initial.scenes.steam.overrides.display={brightness:88}
initial.current='steam'
const rows=[]
for(const side of ['ac','dc'])for(const kind of ['global','failure','activation','replaced','retire','supply','revision','corrupt','absent','unchanged']){
 const doc=structuredClone(initial)
 if(kind==='corrupt')doc.global.display='invalid'
 if(kind==='revision')doc.revision=Number.MAX_SAFE_INTEGER
 const value=side==='ac'?0:100
 if(kind==='unchanged')doc.global.display.brightness=value
 let settings={extensions:{bootModes:kind==='absent'?undefined:doc,other:5}}
 const original=JSON.parse(JSON.stringify(settings))
 let level=54,commits=0,fault='',game=null,activations=0,writes=0
 const journal=new Map(),timers=new Set()
 const clock={
  setTimeout(cb,ms){
   assert.equal(ms,1000)
   const fire=()=>{timers.delete(fire);cb()}
   timers.add(fire);return fire
  },
  clearTimeout(handle){timers.delete(handle)}
 }
 const localStorage={getItem:k=>journal.get(k)??null,setItem:(k,v)=>journal.set(k,v),removeItem:k=>journal.delete(k)}
 const restore=evaluate(source('brightnessRestore'),{},{localStorage})
 const invoke=async(cmd,request)=>{
  assert.equal(cmd,'game.menuLevel')
  if(kind==='global'&&commits>0)assert.equal(request.rememberGlobalBrightness,undefined,'automatic updates cannot own the boot preference')
  const args={...request,menuDocument:1,...('value' in request?{expiresAt:3500}:{})}
  const reply=JSON.parse(execFileSync(native,[],{input:JSON.stringify({level,settings,args,side,fault}),encoding:'utf8',timeout:5000}))
  level=reply.level
  settings=reply.settings
  commits+=reply.commits
  activations+=reply.activations
  writes+=reply.writes
  return reply.result
 }
 const ui=evaluate(source('menuBrightness'),{
  './brightnessRestore':restore,'./ipc':{invoke},'./powerSource':{},
  './powerLifecycleState':{captureSharedPowerPublicationPermit:()=>({operationKey:'1',current:()=>true,wire:{powerScope:[1,0,0],powerPublicationRevision:1}})},
  './gamePolicyTarget':{getPolicyGame:()=>game,isPolicyGameCurrent:()=>true},
  './gameCustomProfileTarget':{captureGameCustomProfileTarget:g=>g},
  './settingsRepository':{getSettingsGeneration:()=>1},
  './performanceSchedule':{loadGameCustomConfig:async()=>({entries:{'a.exe':{enabled:true,menuBrightness:75}}})}
 },clock)
 const hide=ui.showBrightness(false)
 await ui.refreshBrightness()
 assert.equal(ui.brightnessView.value.value,54)
 fault=kind==='failure'?'save':kind
 const confirmed=await ui.commitBrightness(value)
 assert.equal(confirmed===true,['global','absent','unchanged'].includes(kind),kind)
 const edited=settings.extensions.bootModes
 if(kind==='global'){
  assert.equal(level,value)
  const expected=structuredClone(original)
  expected.extensions.bootModes.global.display.brightness=value
  expected.extensions.bootModes.revision++
  console.log(side,kind,'plan',level,'global',edited.global.display.brightness,'commits',commits)
  const fresh=createSettingsFixture(repository,JSON.stringify(settings))
  const reopened=structuredClone((await fresh.repo.loadSettings()).extensions.bootModes)
  assert.deepEqual(reopened,expected.extensions.bootModes)
  for(const mode of seed.model.BOOT_MODE_IDS){
   const a=await runtime(),q=a.ports
   const stop=await q.startAppPowerWatch()
   q.settings.extensions.bootModes={...structuredClone(reopened),boot:mode,bootEnabled:true}
   q.hooks.bootDisplaySnapshot=()=>({brightness:54,resolution:'1280x800',hz:'60'})
   try{
    await a.boot.restoreSelectedBootMode()
    const writes=q.calls.filter(c=>c.op==='brightness.set').map(c=>c.value)
    console.log(side,mode,writes)
    assert.deepEqual(writes,[mode==='steam'?88:value])
   }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse();stop()}
  }
  assert.deepEqual(settings,expected)
  assert.equal(commits,1)
  game={exe:'a.exe',pid:1,processCreated:'one'}
  await ui.refreshBrightness()
  assert.equal(level,75)
  game=null
  await ui.refreshBrightness()
  assert.equal(level,value)
  assert.equal(commits,1)
  assert.equal(journal.size,0)
  assert.deepEqual(settings,expected)
  // Exercise the same native handler on an automatic retry and on game exit.
  for(const stage of ['create','verify']){
   const prior=writes,put=localStorage.setItem,get=localStorage.getItem
   game={exe:'a.exe',pid:2,processCreated:stage}
   localStorage.setItem=(key,v)=>{
    if(stage==='create')throw Error('journal create failed')
    put(key,v)
    localStorage.getItem=()=>{throw Error('journal readback failed')}
   }
   try{await ui.refreshBrightness()}finally{localStorage.setItem=put;localStorage.getItem=get}
   assert.equal(timers.size,1);assert.equal(level,value);assert.equal(writes,prior)
   const [fire]=timers
   fire()
   for(let i=0;i<20&&ui.brightnessBusy.value;i++)await new Promise(resolve=>setImmediate(resolve))
   assert.equal(ui.brightnessBusy.value,false)
   assert.equal(level,75);assert.equal(writes,prior+1)
   assert.equal(journal.get('ymcc.menu.brightness.restore.v1:'+side),String(value))
   assert.deepEqual(settings,expected)
   game=null
   await ui.refreshBrightness()
   assert.equal(level,value);assert.equal(writes,prior+2)
   assert.equal(commits,1);assert.equal(journal.size,0);assert.equal(timers.size,0)
   assert.deepEqual(settings,expected)
   console.log(side,stage,'retry and exit preserved boot settings')
  }
 }else{
  assert.deepEqual(settings,original)
  assert.equal(commits,0)
  if(['absent','unchanged'].includes(kind))assert.equal(ui.brightnessView.value.value,value)
  else assert.equal(ui.brightnessView.value,undefined,kind)
 }
 if(kind==='failure'||kind==='activation'){
  assert.equal(level,value)
  fault=''
  await ui.refreshBrightness()
  assert.equal(ui.brightnessView.value.value,value)
  assert.equal(commits,0,'refresh must not replay the edit')
  const prior=activations
  assert.equal(await ui.commitBrightness(value),true)
  assert.equal(settings.extensions.bootModes.global.display.brightness,value,side+' '+kind+' same-value retry')
  assert.equal(settings.extensions.bootModes.revision,doc.revision+1)
  assert.equal(commits,1)
  assert.equal(activations,prior+1)
  assert.equal(writes,1,'matching power plan must not be rewritten')
  assert.equal(await ui.commitBrightness(value),true)
  assert.equal(commits,1,'confirmed preference must not churn revisions')
 }
 hide()
 rows.push([side,kind])
}
console.log('PASS',rows.length,'menu scenarios; 8 boots')

