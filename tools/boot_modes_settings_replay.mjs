// Usage: node tools/boot_modes_settings_replay.mjs < one-yeman-settings.json
// Only settings data enters the memory-backed owners. Do not emit profile contents.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {runtimeBundle,require as fixtureRequire} from './boot_modes_fixture/harness.mjs'
import {evidence} from './boot_modes_fixture/inputReceipts.mjs'

const settle=async()=>{for(let n=0;n<12;n++)await new Promise(resolve=>setImmediate(resolve))}
const input=fs.readFileSync(0,'utf8').replace(/^\uFEFF/,'')
const raw=JSON.parse(input)
const settings=raw.gamepad&&raw.rtss?raw:await (async()=>{
 const {compileSettingsConsumer,createSettingsFixture}=await import('./fixtures/settings_baseline.mjs')
 const f=createSettingsFixture(await compileSettingsConsumer(process.cwd()),raw)
 return structuredClone(f.repo.normalizeSettings(raw))
})()
// The release toolchain runs plain Node 22; bundle TS instead of relying on a TS loader.
const hud=await fixtureRequire('esbuild').build({entryPoints:['src/bridge/monitorHudVisibility.ts'],
 bundle:true,write:false,format:'esm',platform:'node'})
const {legacySwitchedHudTiming,withSharedHudTiming}=await import('data:text/javascript;base64,'+
 Buffer.from(hud.outputFiles[0].contents).toString('base64'))
const deck=process.argv.includes('--physical-deck')
if(deck)assert.ok(settings.input?.outputTarget&&settings.gamepad?.mouseBackend==='ymcc')
const deckState=deck?{controlAllowed:false,ymccAvailable:false,reason:'backend_stopped'}:{}
const config=settings.extensions?.bootModes
if(config!=null)assert.equal(config.schema,1)
assert.ok(settings.gamepad&&settings.rtss)
const {createPerformanceMemoryFixture}=await import('./fixtures/performance_memory_fixture.mjs')
const {schedule}=createPerformanceMemoryFixture()
function resetPorts(p){
 p.reset()
 // Physical capability is independent of the mouse provider, and is published again after restart.
 if(deck)p.state.bootPadSnapshot={virtualTargetPolicy:{steamDeckSelfOutputBlocked:true,reason:'physical-steamdeck-self-output-blocked'}}
 p.state.performanceSnapshot=schedule.snapshotPerformanceSchedule
 p.state.performanceControls=schedule.continuousControlsFromSchedule
}
const rows=[]
for(const id of ['global','xbox','steam','xbox-steam'])for(const filesPresent of [false,true])for(const availableAtBoot of [false,true]){
 const fresh=()=>runtimeBundle(undefined,{inMemory:true,reuseCompiled:true})
 let a=await fresh()
 let p=a.ports
 resetPorts(p)
 let stop=await p.startAppPowerWatch()
 let stopReceipts
 try{
  if(deck)p.settings.input=structuredClone(settings.input)
  p.settings.gamepad=structuredClone(settings.gamepad)
  p.settings.rtss=structuredClone(settings.rtss)
  p.state.nativeGamepadFlags.mouseBackend=settings.gamepad.mouseBackend
  Object.assign(p.state.mouse,{mode:settings.gamepad.mouseMode,backend:settings.gamepad.mouseBackend,on:false,...deckState})
  const doc=config==null?a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot()):structuredClone(config)
  p.settings.extensions.bootModes=doc
  p.state.earlyService={known:true,installed:true,automatic:true,running:true,filesPresent}
  const selected=await a.boot.chooseBootMode(id,doc)
  const steam=id==='steam'||id==='xbox-steam'
  const step=selected.preparation.steps.steam.state
  assert.equal(step,steam&&!filesPresent?'skipped':'confirmed')
  // Selecting a mode on this boot must not run it until the next Windows boot.
  await a.boot.restoreSelectedBootMode()
  assert.equal(p.settings.extensions.bootModesStartupResult,undefined)
  const saved=JSON.parse(JSON.stringify(p.settings))
  const command=p.state.earlyCommand
  const steamWrites=()=>p.calls.filter(c=>c.op==='startup.steam').map(c=>c.value)
  assert.deepEqual(steamWrites(),steam&&!filesPresent?[]:[steam])
  stop()
  a=await fresh()
  p=a.ports
  resetPorts(p)
  Object.assign(p.settings,saved)
  p.state.nativeGamepadFlags.mouseBackend=p.settings.gamepad.mouseBackend
  Object.assign(p.state.mouse,{mode:p.settings.gamepad.mouseMode,backend:p.settings.gamepad.mouseBackend,on:false,...deckState})
  // Carry the already prepared command across the restart, independently of service files.
  p.state.earlyCommand=command
  p.state.steam=!!command
  p.state.earlyService={known:true,installed:true,automatic:true,running:true,filesPresent:availableAtBoot}
  stop=await p.startAppPowerWatch()
  p.hooks.bootIdentity=()=> 'fixture-windows-boot-2'
  p.settings.input.startupObservedBoot='fixture-windows-boot-2'
  await a.boot.restoreSelectedBootMode()
  stopReceipts=a.boot.observeBootModeRuntimeReceipts()
  await settle()
  const proof=evidence(a)
  if(deck){
   assert.ok(!p.calls.some(c=>c.op.startsWith('mouse.')))
   assert.ok(JSON.stringify(p.settings.input.buttonMapping)===JSON.stringify(settings.input.buttonMapping),'button mappings changed')
   const pending=structuredClone(proof)
   pending.virtualOutput.physicalReturnPending=true
   await p.emitMemoryIpc('gamepad.state',pending)
   await settle()
   assert.equal(p.settings.extensions.bootModesStartupResult.modules.input.state,'saved')
  }
  await p.emitMemoryIpc('gamepad.state',proof)
  await settle()
  const first=structuredClone(p.settings.extensions.bootModesStartupResult)
  await p.emitMemoryIpc('gamepad.state',proof)
  await settle()
  const r=p.settings.extensions.bootModesStartupResult
  assert.ok(r&&r.mode===id)
  assert.deepEqual(r,first)
  const resolved=a.model.resolveBootMode(p.settings.extensions.bootModes,id)
  const baseline=a.model.normalizeBootModeDocument(doc,doc.global)
  // The gamepad section owns the global choice. Old boot snapshots may still
  // carry a superseded mirror. Apply scene overrides only after this projection.
  const backend=['ymcc','gamebar'].includes(settings.gamepad.mouseBackend)?'ymcc':'joyxoff'
  const policy=settings.gamepad.mouseBackend!=='steam'&&['on','auto'].includes(settings.gamepad.mouseMode)
   ?settings.gamepad.mouseMode:'off'
  Object.assign(baseline.global.input,{mouse:policy==='on'?backend:policy,mousePolicy:policy,mouseBackend:backend})
  // Legacy template switches can carry the only surviving shared HUD timing.
  const recovered=legacySwitchedHudTiming(settings.rtss.monitorOutput,config)
  if(recovered)baseline.global.monitor.preferences=withSharedHudTiming(baseline.global.monitor.preferences,recovered)
  const expected=a.model.resolveBootMode(baseline,id)
  // Steam owns the desktop layout for this virtual persona. A local input
  // receipt cannot confirm it. Never accept unrelated pending operations.
  const delegated=!deck&&expected.input.persona==='steamdeck'&&expected.input.mouse!=null
  assert.deepEqual(r.pending,delegated?['模拟鼠标：由 Steam 管理，桌面鼠标布局状态未确认']:[])
  if(deck){
   const blocked=expected.input.persona==='steamdeck'
   const effective=blocked?'disabled':expected.input.persona
   assert.equal(p.settings.input.outputTarget.persona,effective)
   const active=p.settings.extensions.bootModes.activeSnapshot.input
   assert.equal(active.persona,effective)
   if(effective==='disabled'||r.skipped.some(s=>s.includes('Steam Deck 真机'))){
    assert.equal(active.mouse,null,id+' skipped mouse must not be marked active')
    assert.equal(active.desktopMousePreset,undefined,id+' skipped preset is not a same-boot grant')
    assert.equal(resolved.input.desktopMousePreset,expected.input.desktopMousePreset,id+' preserve portable mouse preset')
   }
   assert.equal(resolved.input.persona,expected.input.persona,'hardware constraints must not rewrite portable presets')
   for(const persona of ['steamdeck','dualsense-edge']){
    const prior=expected.touch.profiles?.[persona]
    for(const key of ['rearMask','rearEnabled','specialMask','specialEnabled']){
     if(prior?.[key]===undefined)continue
     assert.equal(resolved.touch.profiles[persona][key],prior[key],id+' portable '+persona+' '+key)
     assert.equal(p.state.touch[persona]?.[key],prior[key],id+' restored '+persona+' '+key)
    }
   }
   if(blocked){
    assert.ok(r.skipped.some(s=>s.includes('真实 Steam Deck 已跳过同型号虚拟输出')))
    assert.equal(p.settings.input.outputTarget.buttonMappingEnabled,false)
    assert.equal(p.settings.input.outputTarget.gyroEnabled,false)
   }
  }
  assert.equal(p.settings.gamepad.mouseMode,settings.gamepad.mouseMode)
  assert.equal(p.settings.gamepad.mouseBackend,settings.gamepad.mouseBackend)
  assert.equal(resolved.audioOptimization.enabled,expected.audioOptimization.enabled)
  assert.equal(resolved.input.mouse,expected.input.mouse)
  assert.equal(resolved.input.mouseBackend,expected.input.mouseBackend)
  assert.equal(resolved.monitor.preferences.ymccVisibility,expected.monitor.preferences.ymccVisibility)
  assert.equal(r.skipped.some(s=>s.includes('EarlyStart')),steam&&!availableAtBoot)
  assert.deepEqual(steamWrites(),steam&&availableAtBoot&&!filesPresent?[true]:[])
  // Report only fixed module identifiers, never diagnostic text or user application paths.
  const skippedModules=Object.keys(r.modules).filter(key=>a.model.BOOT_MODE_MODULES.includes(key)&&r.modules[key].state==='skipped')
  rows.push({id,filesPresent,availableAtBoot,step,status:r.status,skipped:r.skipped.length,pending:r.pending.length,
   skippedModules,deckSelfOutputBlocked:deck&&expected.input.persona==='steamdeck'})
 }finally{
  stopReceipts?.()
  a.boot.cancelBootModeLaunches()
  a.boot.cancelBootModeDeferredMouse()
  stop()
 }
}
console.log(JSON.stringify({simulated:true,cases:rows.length,rows}))
