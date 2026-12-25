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
const {legacySwitchedHudTiming,withSharedHudTiming,effectiveMonitorOutput}=await import('data:text/javascript;base64,'+
 Buffer.from(hud.outputFiles[0].contents).toString('base64'))
const monitor=process.argv.includes('--saved-monitor')
 ? (await (await import('./boot_modes_fixture/monitorOwner.mjs')).compileMonitorOwner(null,{inMemory:true})).m.monitor
 : null
async function seedMonitor(p){
 if(!monitor)return
 p.state.monitor=structuredClone(await monitor.readMonitorOutputPreferences(async()=>({
  ...p.settings.rtss,monitorOutput:effectiveMonitorOutput(p.settings)
 })))
}
// Explicit synthetic panel only. Never infer hardware capabilities from a saved request.
const panel=process.argv.find(arg=>arg.startsWith('--panel='))?.slice(8)
if(panel!==undefined)assert.ok(['1080p120','60-only','rotated'].includes(panel))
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
 if(panel){
  const base={id:'1920x1080@60/0',width:1920,height:1080,refresh:60,orientation:0}
  const angle=panel==='rotated'?2:0
  const fast={...base,id:'1920x1080@120/'+angle,refresh:120,orientation:angle}
  p.state.displayModes={current:base.id,modes:panel==='60-only'?[base]:[base,fast]}
  p.hooks.bootDisplaySnapshot=()=>({brightness:50,resolution:'1920x1080',hz:'60'})
 }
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
 const timer=globalThis.setTimeout
 let fireDelay
 const launch=config?.global?.softwareLaunch
 const audio=config?.global?.audioOptimization?.enabled===true
 const delay=launch?.delay
 // Only capture the configured scene timer. Leave IPC timeouts and unrelated timers real.
 const deferredAudio=audio&&launch?.timing==='scene'&&Number.isInteger(delay)&&delay>0&&delay<=30
 try{
  if(deck)p.settings.input=structuredClone(settings.input)
  p.settings.gamepad=structuredClone(settings.gamepad)
  p.settings.rtss=structuredClone(settings.rtss)
  if(monitor&&config)p.settings.extensions.bootModes=structuredClone(config)
  await seedMonitor(p)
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
  await seedMonitor(p)
  p.state.nativeGamepadFlags.mouseBackend=p.settings.gamepad.mouseBackend
  Object.assign(p.state.mouse,{mode:p.settings.gamepad.mouseMode,backend:p.settings.gamepad.mouseBackend,on:false,...deckState})
  // Carry the already prepared command across the restart, independently of service files.
  p.state.earlyCommand=command
  p.state.steam=!!command
  p.state.earlyService={known:true,installed:true,automatic:true,running:true,filesPresent:availableAtBoot}
  stop=await p.startAppPowerWatch()
  p.hooks.bootIdentity=()=> 'fixture-windows-boot-2'
  // Model only the cross-boot marker handoff of initializeBootModeInputStartup.
  // This is a new process and an unclaimed Windows boot, not a same-boot restart.
  // Leave the exported output and mappings in place for the renderer to reconcile.
  const nextBoot=p.hooks.bootIdentity()
  assert.notEqual(p.settings.extensions.bootModesAppliedBoot,nextBoot)
  assert.notEqual(p.settings.input.startupAppliedBoot,nextBoot)
  delete p.settings.input.startupRuntimeOff
  p.settings.input.startupAppliedBoot=nextBoot
  p.settings.input.startupObservedBoot=nextBoot
  if(deferredAudio)globalThis.setTimeout=(fn,ms,...args)=>{
   if(ms!==delay*1000)return timer(fn,ms,...args)
   assert.equal(fireDelay,undefined,'duplicate scene timer')
   fireDelay=()=>fn(...args)
   return {}
  }
  await a.boot.restoreSelectedBootMode()
  globalThis.setTimeout=timer
  const completed=a.boot.getBootModeStartupEvidence()
  const wait=deferredAudio?'快捷应用：将在 '+delay+' 秒后启动':
   audio&&launch?.timing==='steam'&&!delay?'快捷应用：等待 Steam 连接':null
  if(wait){
   const result=()=>p.settings.extensions.bootModesStartupResult
   const fx=()=>p.calls.filter(c=>c.op==='ipc.fxsound.setEnabled').length
   assert.equal(result().modules.audioOptimization.state,'waiting')
   assert.ok(result().pending.includes(wait),id+' missing scheduled startup')
   assert.equal(fx(),0,'FxSound must not start early')
   if(deferredAudio){
    assert.equal(typeof fireDelay,'function')
    fireDelay()
   }else{
    p.state.steamUi={known:true,running:true,mode:'bigpicture',pid:4321,birth:'12345',reason:'fixture-connected'}
    await p.emitMemoryIpc('steam.uiStateChanged',{})
    await p.emitMemoryIpc('steam.uiStateChanged',{})
   }
   await settle()
   assert.equal(fx(),1,id+' expected one delayed audio request')
   assert.equal(result().modules.audioOptimization.state,'active')
   assert.deepEqual(a.boot.getBootModeStartupEvidence(),completed,'late dispatch must not rewrite boot diagnostics')
  }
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
   assert.equal(p.settings.extensions.bootModesStartupResult.modules.gyro.state,'saved',id+' no gyro receipt during physical handback')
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
   if(effective==='disabled'){
    // A temporary gyro toggle in the exported runtime is not a virtual
    // sensor grant. A blocked portable bank must remain editable elsewhere.
    assert.equal(p.settings.input.outputTarget.gyroEnabled,false,id+' virtual sensor without output')
    assert.equal(r.modules.gyro.state,'disabled',id+' disabled sensor requires matching proof')
    assert.equal(r.modules.gyro.proof?.inputRevision,p.settings.input.revision,id+' stale sensor proof')
    assert.equal(r.modules.input.proof?.inputRevision,p.settings.input.revision,id+' stale input proof')
    assert.equal(resolved.gyro.motion?.enabled,expected.gyro.motion?.enabled,id+' portable gyro intent changed')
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
  const deckyWrites=p.calls.filter(c=>c.op==='decky.set').map(c=>c.value)
  if(typeof expected.steamDecky.enabled!=='boolean'){
   assert.equal(r.modules.steamDecky.state,'skipped')
   assert.equal(r.modules.steamDecky.detail,'预设选择尚未确认')
   assert.deepEqual(deckyWrites,[])
  }
  if(panel){
   assert.equal(expected.display.resolution,'1920x1080')
   assert.equal(String(expected.display.hz),'120')
   const active=p.settings.extensions.bootModes.activeSnapshot.display
   const supported=panel==='1080p120'
   assert.equal(r.modules.display.state,supported?'active':'skipped')
   assert.equal(active.resolution,'1920x1080')
   assert.equal(String(active.hz),supported?'120':'60')
   assert.equal(active.brightness,expected.display.brightness)
   assert.equal(resolved.display.resolution,'1920x1080')
   assert.equal(String(resolved.display.hz),'120')
   assert.deepEqual(p.calls.filter(c=>c.op==='display.set').map(c=>c.value.id),supported?['1920x1080@120/0']:[])
  }
  let hudTiming,monitorDispatches
  if(monitor){
   const requests=p.calls.filter(c=>c.op==='monitor.apply')
   monitorDispatches=requests.length
   const reopened=await monitor.readMonitorOutputPreferences(async()=>({
    ...p.settings.rtss,monitorOutput:effectiveMonitorOutput(p.settings)
   }))
   hudTiming=reopened.ymccVisibility
   for(const prefs of [reopened,p.state.monitor,...requests.map(c=>c.value)]){
    assert.equal(prefs.ymccVisibility,expected.monitor.preferences.ymccVisibility,id+' shared timing')
    assert.equal(prefs.ymcc.visibility,hudTiming,id+' display mirror')
   }
  }
  assert.equal(r.skipped.some(s=>s.includes('EarlyStart')),steam&&!availableAtBoot)
  assert.deepEqual(steamWrites(),steam&&availableAtBoot&&!filesPresent?[true]:[])
  // Report only fixed module identifiers, never diagnostic text or user application paths.
  const skippedModules=Object.keys(r.modules).filter(key=>a.model.BOOT_MODE_MODULES.includes(key)&&r.modules[key].state==='skipped')
  rows.push({id,filesPresent,availableAtBoot,step,status:r.status,skipped:r.skipped.length,pending:r.pending.length,
   skippedModules,hudTiming,monitorDispatches,panel,deckyWrites,deckSelfOutputBlocked:deck&&expected.input.persona==='steamdeck'})
 }finally{
  globalThis.setTimeout=timer
  stopReceipts?.()
  a.boot.cancelBootModeLaunches()
  a.boot.cancelBootModeDeferredMouse()
  stop()
 }
}
console.log(JSON.stringify({simulated:true,cases:rows.length,rows}))
