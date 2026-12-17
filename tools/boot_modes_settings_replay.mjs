// Usage: node tools/boot_modes_settings_replay.mjs < one-yeman-settings.json
// Only settings data enters the memory-backed owners. Do not emit profile contents.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {runtimeBundle} from './boot_modes_fixture/harness.mjs'
import {evidence} from './boot_modes_fixture/inputReceipts.mjs'

const settle=async()=>{for(let n=0;n<12;n++)await new Promise(resolve=>setImmediate(resolve))}
const input=fs.readFileSync(0,'utf8').replace(/^\uFEFF/,'')
const settings=JSON.parse(input)
const config=settings.extensions?.bootModes
assert.equal(config?.schema,1)
assert.ok(settings.gamepad&&settings.rtss)
const rows=[]
for(const id of ['global','xbox','steam','xbox-steam'])for(const filesPresent of [false,true])for(const availableAtBoot of [false,true]){
 const fresh=()=>runtimeBundle(undefined,{inMemory:true,reuseCompiled:true})
 let a=await fresh()
 let p=a.ports
 p.reset()
 let stop=await p.startAppPowerWatch()
 let stopReceipts
 try{
  p.settings.gamepad=structuredClone(settings.gamepad)
  p.settings.rtss=structuredClone(settings.rtss)
  p.state.nativeGamepadFlags.mouseBackend=settings.gamepad.mouseBackend
  Object.assign(p.state.mouse,{mode:settings.gamepad.mouseMode,backend:settings.gamepad.mouseBackend,on:false})
  const doc=structuredClone(config)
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
  p.reset()
  Object.assign(p.settings,saved)
  p.state.nativeGamepadFlags.mouseBackend=p.settings.gamepad.mouseBackend
  Object.assign(p.state.mouse,{mode:p.settings.gamepad.mouseMode,backend:p.settings.gamepad.mouseBackend,on:false})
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
  await p.emitMemoryIpc('gamepad.state',proof)
  await settle()
  const first=structuredClone(p.settings.extensions.bootModesStartupResult)
  await p.emitMemoryIpc('gamepad.state',proof)
  await settle()
  const r=p.settings.extensions.bootModesStartupResult
  assert.ok(r&&r.mode===id)
  assert.deepEqual(r,first)
  assert.deepEqual(r.pending,[])
  const resolved=a.model.resolveBootMode(p.settings.extensions.bootModes,id)
  const baseline=a.model.normalizeBootModeDocument(config,config.global)
  // The gamepad section owns the global choice. Old boot snapshots may still
  // carry a superseded mirror. Apply scene overrides only after this projection.
  const backend=['ymcc','gamebar'].includes(settings.gamepad.mouseBackend)?'ymcc':'joyxoff'
  const policy=settings.gamepad.mouseBackend!=='steam'&&['on','auto'].includes(settings.gamepad.mouseMode)
   ?settings.gamepad.mouseMode:'off'
  Object.assign(baseline.global.input,{mouse:policy==='on'?backend:policy,mousePolicy:policy,mouseBackend:backend})
  const expected=a.model.resolveBootMode(baseline,id)
  assert.equal(p.settings.gamepad.mouseMode,settings.gamepad.mouseMode)
  assert.equal(p.settings.gamepad.mouseBackend,settings.gamepad.mouseBackend)
  assert.equal(resolved.audioOptimization.enabled,expected.audioOptimization.enabled)
  assert.equal(resolved.input.mouse,expected.input.mouse)
  assert.equal(resolved.input.mouseBackend,expected.input.mouseBackend)
  assert.equal(resolved.monitor.preferences.ymccVisibility,expected.monitor.preferences.ymccVisibility)
  assert.equal(r.skipped.some(s=>s.includes('EarlyStart')),steam&&!availableAtBoot)
  assert.deepEqual(steamWrites(),steam&&availableAtBoot&&!filesPresent?[true]:[])
  rows.push({id,filesPresent,availableAtBoot,step,status:r.status,skipped:r.skipped.length,pending:r.pending.length})
 }finally{
  stopReceipts?.()
  a.boot.cancelBootModeLaunches()
  a.boot.cancelBootModeDeferredMouse()
  stop()
 }
}
console.log(JSON.stringify({simulated:true,cases:rows.length,rows}))
