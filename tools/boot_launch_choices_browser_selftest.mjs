import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import {runtimeBundle,listenBootFixture,workspaceChromium,launchBootBrowser,withBootBrowserScratch} from './boot_modes_fixture/harness.mjs'
import {bootPageServer,buildBrowser} from './boot_modes_fixture/buildBrowser.mjs'
import {withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs'

await withHwinfoFixtureOutput(null,'browser',async(dir,_env,measure)=>{
 const profile=path.join(dir,'session')
 fs.mkdirSync(profile)
 await withBootBrowserScratch(profile,()=>measure(profile),async()=>{
  const runtime=await runtimeBundle(dir,{inMemory:true})
  const seed=await runtime.boot.captureBootModeSnapshot()
  // Native detects efficiency classes and SMT independently. Feed real
  // support decisions to the editor, not a hand-authored combined flag.
  const capabilities=async(detected,smtLogical,smtPhysical)=>{
   runtime.ports.state.corePolicyCapabilities={detected,heterogeneous:detected,efficiencyClasses:detected?[0,1]:[],
    smtAvailable:smtLogical>smtPhysical&&smtPhysical>0,smtLogical,smtPhysical}
   const {smt,hybridCores}=await runtime.boot.readBootModeSupport('performance')
   return {smt,hybridCores}
  }
  const stopPower=await runtime.ports.startAppPowerWatch()
  let smtOnly,missingSmt
  try{
   smtOnly=await capabilities(false,16,8)
   missingSmt=await capabilities(true,0,0)
   assert.deepEqual([smtOnly.smt.state,smtOnly.hybridCores.state],['supported','unknown'])
   assert.deepEqual([missingSmt.smt.state,missingSmt.hybridCores.state],['unknown','supported'])
   for(const detected of [true,false]){
    assert.equal((await capabilities(detected,8,8)).smt.state,'unsupported')
    assert.equal((await capabilities(detected,4,8)).smt.state,'unknown')
   }
  }finally{delete runtime.ports.state.corePolicyCapabilities;stopPower()}
  seed.steamDecky.enabled=null
  seed.frameGeneration.enabled=null
  const built=await buildBrowser(dir,seed,{inMemory:true})
  const server=bootPageServer(built,()=>{})
  await listenBootFixture(server)
  let session
  try{
   session=await launchBootBrowser(workspaceChromium)
   const origin='http://127.0.0.1:'+server.address().port
   for(const height of [720,800]){
    const page=await session.browser.newPage({viewport:{width:1280,height}})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(4000)
    await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
    await page.goto(origin+'/')
    const button=name=>page.getByRole('button',{name,exact:true})
    const editor=page.locator('.boot-workbench')
    const read=()=>page.evaluate(()=>window.__bootMemory.document)
    const fields=[['steam','steamDecky','Decky 开机操作','停用','启用']]
    const unset='未设置（开机跳过）'
    // A transient topology failure is not a permanent unsupported CPU.
    await page.evaluate(partial=>{
     const m=window.__bootMemory
     m.setSmtFixture('off')
     m.support.smt.state=m.support.hybridCores.state=m.support.performance.state='unknown'
     if(partial){
      Object.assign(m.support,partial)
      m.support.performance.state='supported'
     }
     m.holdSupportCategory='performance'
    },height===720?missingSmt:null)
    await button('编辑配置').click()
    const visit=async id=>editor.locator('[data-boot-category="'+id+'"]').click()
    const countCpu=()=>page.evaluate(()=>window.__bootMemory.supportReads.filter(v=>v==='performance').length)
    await page.waitForFunction(()=>!!window.__bootMemory.releaseSupportRead)
    await visit('sound')
    await visit('performance')
    assert.equal(await countCpu(),1,'share an in-flight capability read')
    await page.evaluate(()=>window.__bootMemory.releaseSupportRead())
    await page.waitForFunction(()=>!window.__bootMemory.releaseSupportRead)
    const waitingSmt=editor.locator('.shared-quick button').filter({hasText:'超线程'})
    assert(await waitingSmt.isDisabled())
    assert.match(await waitingSmt.innerText(),/待确认/)
    if(height===720){
     await visit('sound')
     await page.evaluate(partial=>Object.assign(window.__bootMemory.support,partial),smtOnly)
     await visit('performance')
     await page.waitForFunction(()=>Array.from(document.querySelectorAll('.shared-quick button[aria-pressed="false"]:not(:disabled)')).some(el=>el.innerText.includes('超线程')))
     assert.match(await waitingSmt.innerText(),/关闭/)
     assert.equal(await countCpu(),2)
     await visit('sound')
    }else{
     const slider=editor.locator('[data-field="performance.controls.ac.tdpCeiling"] input')
     await slider.fill('39')
     await slider.dispatchEvent('change')
     await editor.getByRole('button',{name:'收起',exact:true}).click()
    }
    await page.evaluate(()=>{
     const {support}=window.__bootMemory
     support.smt.state=support.hybridCores.state=support.performance.state='supported'
    })
    if(height===720)await visit('performance')
    else await button('继续编辑').click()
    assert.equal(await countCpu(),height===720?3:2,'re-entering performance must retry unknown CPU capabilities')
    await editor.locator('[data-field="performance.controls.ac.auto.coreSplit"]').waitFor()
    assert.equal(await waitingSmt.getAttribute('aria-pressed'),'false')
    await visit('sound')
    await visit('performance')
    assert.equal(await countCpu(),height===720?3:2,'do not re-probe confirmed capabilities')
    assert.equal(await button('保存配置').isDisabled(),height===720)
    if(height===800)assert.equal(await editor.locator('[data-field="performance.controls.ac.tdpCeiling"] input').inputValue(),'39')
    await page.goto(origin+'/')
    await page.evaluate(()=>{
     window.__bootMemory.smtPort={writes:[]}
     window.__bootMemory.setSmtFixture('off')
    })
    await button('编辑配置').click()
    await editor.locator('[data-boot-category="performance"]').click()
    const smt=editor.locator('.shared-quick button').filter({hasText:'超线程'})
    const smtState=async value=>page.waitForFunction(pressed=>{
     const el=document.querySelector('.shared-quick button')
     return el&&!el.disabled&&el.getAttribute('aria-pressed')===pressed
    },String(value))
    const smtWrites=()=>page.evaluate(()=>window.__bootMemory.smtPort.writes)
    const beforeSmt=await read()
    const expected=[]
    await editor.locator('[data-boot-category="sound"]').click()
    await page.evaluate(()=>window.__bootMemory.holdSmtRead=true)
    await editor.locator('[data-boot-category="performance"]').click()
    await page.waitForFunction(()=>!!window.__bootMemory.releaseSmtRead)
    assert.match(await smt.innerText(),/待确认/)
    await page.evaluate(()=>window.__bootMemory.setSmtFixture('default',true))
    await smt.click()
    await smtState(true)
    await page.evaluate(()=>window.__bootMemory.releaseSmtRead())
    await page.waitForFunction(()=>!window.__bootMemory.releaseSmtRead)
    assert.equal(await smt.getAttribute('aria-pressed'),'true','late initial read must not undo a refresh')
    assert.deepEqual(await smtWrites(),[],'unknown state can only be refreshed')
    await page.evaluate(()=>window.__bootMemory.smtPort.holdRead=true)
    await smt.click()
    await page.waitForFunction(()=>!!window.__bootMemory.smtPort.releaseRead)
    await page.evaluate(()=>{
     const port=window.__bootMemory.smtPort
     window.__bootMemory.setSmtFixture('off')
     port.holdRead=false
     port.releaseRead()
     delete port.releaseRead
    })
    await smtState(false)
    assert.deepEqual(await smtWrites(),[])
    for(const mode of runtime.model.BOOT_MODE_IDS){
     await editor.locator('[data-preview-mode="'+mode+'"]').click()
     await smtState(false)
     // The saved policy changed elsewhere, but this renderer still displays Off.
     await page.evaluate(()=>window.__bootMemory.setSmtFixture('default',true))
     await smt.click()
     assert.deepEqual(await smtWrites(),expected,'a stale off button must not turn an already enabled policy off')
     await smtState(true)
     await smt.click()
     await smtState(false)
     expected.push('off')
     await page.evaluate(()=>window.__bootMemory.smtPort.holdResult=true)
     await smt.click()
     await page.waitForFunction(()=>!!window.__bootMemory.smtPort.releaseResult)
     await page.evaluate(()=>{
      const p=window.__bootMemory.smtPort
      window.__bootMemory.setSmtFixture('off')
      p.holdResult=false
      p.releaseResult()
      delete p.releaseResult
     })
     await smtState(false)
     expected.push('default')
     assert.deepEqual(await smtWrites(),expected)
     assert.deepEqual(await read(),beforeSmt)
     assert(await button('保存配置').isDisabled())
    }
    await page.goto(origin+'/')
    await page.evaluate(()=>{
     window.__bootMemory.seedCcdRetry()
     window.__bootMemory.setCcdFailure('probe_failed')
    })
    await button('编辑配置').click()
    await visit('performance')
    const probes=()=>page.evaluate(()=>window.__bootMemory.nativeCalls.filter(c=>c.op==='fixture.ccdProbe').length)
    assert.equal(await probes(),1,'a transient CCD failure must be retried on performance page entry')
    await editor.locator('[aria-label="CCD 调度"]').waitFor()
    await visit('sound')
    await visit('performance')
    assert.equal(await probes(),1,'reuse confirmed topology')
    await visit('sound')
    await page.evaluate(()=>{
     window.__bootMemory.setCcdFailure('probe_failed')
     window.__bootMemory.setCcdBusy(true)
    })
    await visit('performance')
    assert.equal(await probes(),1,'do not overlap a pending CCD command')
    await page.evaluate(()=>window.__bootMemory.setCcdBusy(false))
    await editor.locator('[aria-label="CCD 调度"]').waitFor({timeout:2500})
    assert.equal(await probes(),2,'retry a deferred topology read without leaving the editor')
    const ceilingDraft=editor.locator('[data-field="performance.controls.ac.tdpCeiling"] input')
    await ceilingDraft.fill('37')
    await ceilingDraft.dispatchEvent('change')
    await editor.getByRole('button',{name:'收起',exact:true}).click()
    await page.evaluate(()=>window.__bootMemory.setCcdFailure('cache_read_failed'))
    await button('继续编辑').click()
    await editor.locator('[aria-label="CCD 调度"]').waitFor()
    assert.equal(await probes(),3,'reopening a retained draft should recover a failed CCD probe')
    assert.equal(await ceilingDraft.inputValue(),'37')
    await visit('sound')
    await page.evaluate(()=>window.__bootMemory.setCcdFailure('fewer_than_two_domains'))
    await visit('performance')
    assert.equal(await probes(),3,'do not retry confirmed unsupported hardware')
    assert.equal(await editor.locator('[aria-label="CCD 调度"]').count(),0)
    assert(await button('保存配置').isEnabled())
    assert.notEqual((await read()).global.performance.controls.ac.tdpCeiling,37)
    await page.goto(origin+'/')
    await page.evaluate(smt=>{
     window.__bootMemory.seedCcdRetry()
     window.__bootMemory.support.smt=smt
    },smtOnly.smt)
    await button('编辑配置').click()
    await editor.locator('[data-boot-category="performance"]').click()
    const ccd=editor.locator('[aria-label="CCD 调度"]')
    const retry=async()=>{
     await ccd.click()
     const menu=page.locator('#'+await ccd.getAttribute('aria-controls'))
     await menu.getByRole('option',{name:/CCD · 2/}).click()
     await menu.waitFor({state:'detached'})
     await page.evaluate(()=>window.__bootAfterRender())
    }
    const beforeCcd=await read()
    for(const [index,mode] of runtime.model.BOOT_MODE_IDS.entries()){
     await editor.locator('[data-preview-mode="'+mode+'"]').click()
     await page.evaluate(()=>{
      window.__bootMemory.seedCcdRetry()
      window.__bootMemory.setCcdProbeAvailable(false)
     })
     // No SMT port here: a failed global SMT read must not hide CCD feedback.
     await editor.locator('.shared-quick button').filter({hasText:'超线程'}).click()
     const smtError=editor.getByText('超线程未确认',{exact:true})
     await smtError.waitFor()
     await retry()
     await editor.getByText('CCD 当前档位未确认，未保存，请重试',{exact:true}).waitFor({timeout:2500})
     assert(await smtError.isVisible(),'CCD feedback must not erase an unresolved SMT failure')
     assert.equal(await page.evaluate(()=>window.__bootMemory.ccdSaved()),1)
     await page.evaluate(()=>window.__bootMemory.setCcdProbeAvailable(true))
     await retry()
     const ccdSaved=editor.getByText('CCD 全局设置已保存',{exact:true})
     await ccdSaved.waitFor()
     assert(await smtError.isVisible())
     await page.evaluate(()=>window.__bootMemory.setSmtFixture('off'))
     await smtError.waitFor({state:'hidden',timeout:2500})
     assert(await ccdSaved.isVisible(),'SMT recovery must not erase CCD acknowledgement')
     assert.equal(await page.evaluate(()=>window.__bootMemory.ccdSaved()),2,'same CCD must retry an unconfirmed save')
     await retry()
     const calls=await page.evaluate(()=>window.__bootMemory.nativeCalls.map(c=>c.op))
     assert.equal(calls.filter(op=>op==='fixture.ccdProbe').length,2*(index+1),'no probe after a confirmed save')
     assert(!calls.includes('ipc.cpu.setCcdMode'),'accepted lease must not be applied twice')
     assert(await button('保存配置').isDisabled())
     assert.deepEqual(await read(),beforeCcd)
    }
    await page.goto(origin+'/')
    // Ceiling edits must not silently create a low/high-power interval.
    await page.waitForSelector('.boot-mode-cards')
    await page.evaluate(()=>{
     const memory=window.__bootMemory, performance=memory.document.global.performance
     for(const [side,coreSplit] of [['ac',0],['dc',30]]){
      const bank=performance.controls[side]
      Object.assign(bank,{mode:'auto',tdp:17,tdpCeiling:35})
      Object.assign(bank.auto,{coreSplit,coreLow:'littleOnly',coreHigh:'bigOnly'})
     }
     performance.frames={ac:{fps:60,ceiling:120,lastFps:60},dc:{fps:30,ceiling:90,lastFps:30}}
     memory.setGlobalPerformance(performance)
    })
    const splitBefore=await read()
    await button('编辑配置').click()
    await editor.locator('[data-preview-mode="global"]').click()
    await editor.locator('[data-boot-category="performance"]').click()
    for(const side of ['ac','dc']){
     await editor.getByRole('button',{name:side==='ac'?'交流电 AC':'电池 DC',exact:true}).click()
     const row=editor.locator('[data-field="performance.controls.'+side+'.auto.coreSplit"]')
     const split=row.locator('input')
     assert.equal(await split.getAttribute('min'),'0')
     assert.equal(await split.inputValue(),side==='ac'?'0':'17')
     if(side==='dc')assert.match(await row.innerText(),/30 W（范围外）/)
     const ceiling=editor.locator('[data-field="performance.controls.'+side+'.tdpCeiling"] input')
     await ceiling.fill('25')
     await ceiling.dispatchEvent('change')
     assert.equal(await split.inputValue(),side==='ac'?'0':'25')
    }
    await button('保存配置').click()
    await page.waitForFunction(r=>window.__bootMemory.document.revision>r,splitBefore.revision)
    const splitSaved=await read()
    for(const side of ['ac','dc']){
     const original=splitBefore.global.performance.controls[side].auto
     assert.deepEqual(splitSaved.global.performance.controls[side].auto,{...original,coreSplit:side==='ac'?0:25})
    }
    assert.deepEqual(splitSaved.scenes,splitBefore.scenes)
    if(!await editor.isVisible())await button('编辑配置').click()
    await editor.locator('[data-preview-mode="steam"]').click()
    await editor.locator('[data-boot-category="performance"]').click()
    await editor.getByRole('button',{name:'电池 DC',exact:true}).click()
    const sceneFps=editor.locator('[data-field="performance.frames.dc.fps"] input')
    assert.equal(await sceneFps.getAttribute('max'),'90')
    await sceneFps.fill('29')
    await sceneFps.dispatchEvent('change')
    assert.equal(await sceneFps.getAttribute('max'),'90','editing an inherited FPS must not shrink its ceiling')
    const sceneLimit=editor.locator('[data-field="performance.controls.dc.tdpCeiling"] input')
    await sceneLimit.fill('18')
    await sceneLimit.dispatchEvent('change')
    assert.equal(await editor.locator('[data-field="performance.controls.dc.auto.coreSplit"] input').inputValue(),'18')
    await button('保存配置').click()
    await page.waitForFunction(r=>window.__bootMemory.document.revision>r,splitSaved.revision)
    const limited=await read()
    assert.deepEqual(limited.global.performance.frames,splitBefore.global.performance.frames)
    assert.deepEqual(limited.scenes.steam.overrides.performance.frames,{dc:{fps:29,ceiling:90,lastFps:29}})
    assert.equal(limited.global.performance.controls.dc.auto.coreSplit,25)
    assert.equal(limited.scenes.steam.overrides.performance.controls.dc.tdpCeiling,18)
    assert.equal(limited.scenes.steam.overrides.performance.controls.dc.auto?.coreSplit,undefined,'do not pin an inherited split')
    await page.goto(origin+'/')
    // A cancelled edit must not pin inherited performance values when a
    // different module (Decky below) is subsequently saved.
    await button('编辑配置').click()
    await editor.locator('[data-preview-mode="steam"]').click()
    await editor.locator('[data-boot-category="performance"]').click()
    const follows=editor.locator('[data-boot-module="performance"]').getByRole('button',{name:'跟随全局',exact:true})
    const command=async action=>{
     await page.evaluate(action=>window.__bootGamepad.command(action),action)
     await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    }
    for(const side of ['ac','dc']){
     await editor.getByRole('button',{name:side==='ac'?'交流电 AC':'电池 DC',exact:true}).click()
     const slider=editor.locator('[data-field="performance.controls.'+side+'.tdpCeiling"] input')
     const prior=await slider.inputValue()
     assert.equal(await follows.getAttribute('aria-pressed'),'true')
     await slider.evaluate(el=>window.__bootGamepad.focus(el))
     await command('confirm')
     await command(Number(prior)<150?'slider-increase':'slider-decrease')
     assert.notEqual(await slider.inputValue(),prior)
     assert.equal(await follows.getAttribute('aria-pressed'),'false')
     await command('back')
     assert.equal(await slider.inputValue(),prior)
     assert.equal(await follows.getAttribute('aria-pressed'),'true')
     assert(await button('保存配置').isDisabled())
    }
    await editor.locator('[data-preview-mode="global"]').click()
    let previous=null
    for(const value of [false,true,null,true]){
     if(!await editor.isVisible())await button('编辑配置').click()
     for(const [category,field,name,off,on] of fields){
      await editor.locator('[data-boot-category="'+category+'"]').click()
      const choice=editor.locator('[data-field="'+field+'.enabled"] [aria-label="'+name+'"]')
      const label=v=>v===null?unset:v?on:off
      assert.equal((await choice.innerText()).trim(),label(previous))
      await choice.click()
      const menu=page.locator('#'+await choice.getAttribute('aria-controls'))
      await menu.getByRole('option',{name:label(value),exact:true}).click()
      await menu.waitFor({state:'detached'})
      assert.equal((await choice.innerText()).trim(),label(value))
     }
     assert.equal(await editor.locator('[data-boot-module="frameGeneration"]').count(),0)
     const before=await read()
     await button('保存配置').click()
     await page.waitForFunction(revision=>window.__bootMemory.document.revision>revision,before.revision)
     const saved=await read()
     const doc=runtime.model.normalizeBootModeDocument(saved,seed)
     for(const id of runtime.model.BOOT_MODE_IDS){
      const resolved=runtime.model.resolveBootMode(doc,id)
      for(const [,field] of fields)assert.equal(resolved[field].enabled,value)
      assert.equal(resolved.frameGeneration.enabled,false)
     }
     assert.deepEqual(saved.global.audioOptimization,before.global.audioOptimization)
     assert.deepEqual(saved.scenes,before.scenes)
     assert.equal(await page.evaluate(()=>window.__bootMemory.applyAttempts.length),0)
     if(await editor.isVisible())await editor.locator('[data-boot-close]').click()
     await editor.waitFor({state:'hidden'})
     const testScope=value===true&&previous===null
     previous=value
     if(testScope){
      for(const own of [true,false,true]){
       await button('编辑配置').click()
       await editor.locator('[data-preview-mode="xbox-steam"]').click()
       for(const [category,field,name,,on] of fields){
        await editor.locator('[data-boot-category="'+category+'"]').click()
        const article=editor.locator('[data-boot-module="'+field+'"]')
        await article.getByRole('button',{name:own?'单独设置':'跟随全局',exact:true}).click()
        if(own){
         const choice=article.locator('[aria-label="'+name+'"]')
         if((await choice.innerText()).trim()===on){
          assert.equal((await read()).scenes['xbox-steam'].rememberedOverrides?.[field],undefined)
          await choice.click()
          const menu=page.locator('#'+await choice.getAttribute('aria-controls'))
          await menu.getByRole('option',{name:unset,exact:true}).click()
          await menu.waitFor({state:'detached'})
         }
         assert.equal((await choice.innerText()).trim(),unset)
        }
       }
       const revision=(await read()).revision
       await button('保存配置').click()
       await page.waitForFunction(r=>window.__bootMemory.document.revision>r,revision)
       const current=runtime.model.normalizeBootModeDocument(await read(),seed)
       for(const id of runtime.model.BOOT_MODE_IDS)for(const [,field] of fields)
        assert.equal(runtime.model.resolveBootMode(current,id)[field].enabled,own&&id==='xbox-steam'?null:true)
       if(await editor.isVisible())await editor.locator('[data-boot-close]').click()
       await editor.waitFor({state:'hidden'})
      }
     }
    }
    const choose=async(name,label)=>{
     const choice=editor.locator('[aria-label="'+name+'"]')
     await choice.click()
     const menu=page.locator('#'+await choice.getAttribute('aria-controls'))
     await menu.getByRole('option',{name:label,exact:true}).click()
     await menu.waitFor({state:'detached'})
    }
    for(const keep of [false,true]){
     await button('编辑配置').click()
     await editor.locator('[data-preview-mode="global"]').click()
     await editor.locator('[data-boot-category="sound"]').click()
     const slider=editor.locator('[data-field="output.volume"] input[type=range]')
     assert.equal(await slider.isDisabled(),!keep)
     await choose('开机音量',keep?'保持当前':'指定音量')
     assert.equal(await slider.isDisabled(),keep)
     if(!keep)await slider.press('Home')
     await choose('Wi-Fi',keep?'保持当前':'关闭')
     await choose('蓝牙',keep?'保持当前':'开启')
     const revision=(await read()).revision
     await button('保存配置').click()
     await page.waitForFunction(r=>window.__bootMemory.document.revision>r,revision)
     const doc=runtime.model.normalizeBootModeDocument(await read(),seed)
     for(const id of runtime.model.BOOT_MODE_IDS){
      const resolved=runtime.model.resolveBootMode(doc,id)
      assert.equal(resolved.output.volume,keep?null:0)
      assert.deepEqual(resolved.wireless,{wifi:keep?null:false,bluetooth:keep?null:true})
     }
     if(await editor.isVisible())await editor.locator('[data-boot-close]').click()
     await editor.waitFor({state:'hidden'})
    }
    assert.equal(await page.evaluate(()=>window.__bootMemory.applyAttempts.length),0)
    // Exercise the actual dropdown and scene editor, including a partial
    // old racing bank and an FPS curve that only exists at the top level.
    await page.goto(origin+'/')
    await page.waitForSelector('.boot-mode-cards')
    const nodes=[[0,0.75],[0.2,0.1],[0.8,0.9],[1,0.4]]
    await page.evaluate(curve=>window.__bootMemory.setGyroFixture({
     activePreset:'fps',preset:'fps',enabled:false,virtualPadLink:false,outputMode:'disabled',
     outputShape:'square',invertVertical:true,motionSensitivityArray:curve,
     motionMode:'on',motionTrigger:'RB',outputAxis:'xy',outputStick:'right',
     presets:{racing:{steeringMaxAngle:42},custom:{gyroWeight:1.4}}
    }),nodes)
    const initialGyro=(await read()).global.gyro
    const gyroPanel=editor.locator('[data-boot-module="gyro"]')
    const gyroScope=name=>gyroPanel.getByRole('button',{name,exact:true}).click()
    const openGyro=async()=>{
     await button('编辑配置').click()
     await editor.locator('[data-preview-mode="xbox"]').click()
     await visit('gyro')
     await gyroPanel.waitFor()
    }
    const saveGyro=async()=>{
     const revision=(await read()).revision
     await button('保存配置').click()
     await page.waitForFunction(r=>window.__bootMemory.document.revision>r,revision)
     if(await editor.isVisible())await editor.locator('[data-boot-close]').click()
     await editor.waitFor({state:'hidden'})
     const doc=await read()
     assert.deepEqual(doc.global.gyro,initialGyro)
     assert.equal(doc.scenes.steam.overrides.gyro,undefined)
     assert.equal(doc.scenes['xbox-steam'].overrides.gyro,undefined)
     return doc.scenes.xbox
    }
    await openGyro()
    await gyroScope('单独设置')
    await choose('使用预设','赛车')
    const race=(await saveGyro()).overrides.gyro.motion
    assert.deepEqual([race.activePreset,race.outputStick,race.outputAxis,race.steeringMaxAngle,race.outputShape,race.invertVertical],
     ['racing','left','x',42,'circle',false])
    assert.equal(race.virtualPadLink,false)
    assert.equal(race.presets.fps.motionMode,'suppress')
    assert.deepEqual(race.presets.fps.motionSensitivityArray,nodes)
    assert.equal(race.motionSensitivityArray.length,49)
    await openGyro()
    assert.equal((await gyroPanel.locator('[aria-label="使用预设"]').innerText()).trim(),'赛车')
    await choose('使用预设','Steam')
    assert.equal(await gyroPanel.locator('[aria-label="触发方式"]').count(),0)
    await choose('使用预设','FPS 射击')
    const fps=(await saveGyro()).overrides.gyro.motion
    assert.deepEqual([fps.activePreset,fps.motionMode,fps.motionTrigger,fps.outputShape,fps.invertVertical],
     ['fps','on','RB','square',true])
    assert.deepEqual(fps.motionSensitivityArray,nodes)
    assert.equal(fps.presets.steam.motionTrigger,null)
    assert.equal(fps.presets.racing.steeringMaxAngle,42)
    await openGyro()
    await gyroScope('跟随全局')
    const inherited=await saveGyro()
    assert.equal(inherited.overrides.gyro,undefined)
    assert.deepEqual(inherited.rememberedOverrides.gyro.motion,fps)
    await openGyro()
    await gyroScope('单独设置')
    assert.deepEqual((await saveGyro()).overrides.gyro.motion,fps)
    assert.equal(await page.evaluate(()=>window.__bootMemory.applyAttempts.length),0)
    console.log('PASS',height,'gyro dropdown selection, legacy curve, Steam trigger ownership, reopen and inheritance')
    // Pass the actual browser-authored bank through the production draft
    // save and next-boot pipelines; only the IO ports are in memory.
    const selectedMotion=height===720?race:fps
    for(const id of runtime.model.BOOT_MODE_IDS){
     const a=await runtimeBundle(dir,{inMemory:true,reuseCompiled:true}),q=a.ports
     const stop=await q.startAppPowerWatch()
     try{
      const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot())
      doc.boot=id;doc.bootEnabled=true
      doc.global.input.persona=doc.global.input.outputTarget.persona='elite'
      q.settings.extensions.bootModes=doc
      const {document:opened}=await a.boot.loadBootModes({editorOnly:true})
      const draft=structuredClone(opened)
      const layer=id==='global'?draft.global:draft.scenes[id].overrides
      layer.gyro={motion:structuredClone(selectedMotion)}
      const before=structuredClone(q.settings.input)
      await a.boot.saveBootModes(draft,opened.revision,undefined,opened)
      assert.deepEqual(q.settings.input,before,id+' saving editor must not apply input')
      assert.equal(q.calls.some(c=>c.op==='input.cas'),false)
      const durable=structuredClone(q.settings)
      await a.boot.restoreSelectedBootMode()
      assert.deepEqual(q.settings,durable,id+' explicit save must defer this boot')
      const next=await runtimeBundle(dir,{inMemory:true,reuseCompiled:true}),p=next.ports
      Object.assign(p.settings,JSON.parse(JSON.stringify(durable)))
      const boot='fixture-windows-boot-2'
      p.settings.input.startupObservedBoot=boot
      p.hooks.bootIdentity=()=>boot
      const release=await p.startAppPowerWatch()
      try{
       await next.boot.restoreSelectedBootMode()
       assert.equal(p.settings.extensions.bootModesActiveBoot,boot)
       const saved=(await next.boot.loadBootModes({overviewOnly:true})).document
       assert.equal(saved.current,id)
       for(const motion of [next.model.resolveBootMode(saved,id).gyro.motion,saved.activeSnapshot.gyro.motion,p.settings.input.gyroMotion]){
        for(const key of ['enabled','activePreset','motionMode','motionTrigger','outputStick','outputAxis','outputShape','motionSensitivityArray'])
         assert.deepEqual(motion[key],selectedMotion[key],id+' '+key)
        assert.deepEqual(motion.presets.fps.motionSensitivityArray,nodes,id+' inactive or current FPS curve')
       }
      }finally{next.boot.cancelBootModeLaunches();next.boot.cancelBootModeDeferredMouse();release()}
     }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse();stop()}
    }
    console.log('PASS',height,'four-mode draft save and startup replay of browser-authored',selectedMotion.activePreset)
    await page.goto(origin+'/')
    await page.waitForSelector('.boot-mode-cards')
    await page.evaluate(()=>window.__bootMemory.setGlobalMonitor({
     enabled:true,output:'ymcc',popupEnabled:false,cpuThrottleAlert:true,cpuTemperatureAlert:true,cpuTemperatureLimit:85
    }))
    await button('编辑配置').click()
    await editor.locator('[data-preview-mode="global"]').click()
    await editor.locator('[data-boot-category="monitor"]').click()
    const panel=editor.locator('[data-boot-module="monitor"]')
    const throttle=panel.locator('label').filter({hasText:'降频通知'}).locator('button')
    const temperature=panel.locator('[aria-label="高温通知"]')
    const popup=panel.getByRole('button',{name:'弹出提示',exact:true})
    assert.equal(await popup.getAttribute('aria-pressed'),'false')
    assert.equal(await throttle.getAttribute('aria-pressed'),'false','muted throttle must appear off')
    assert.equal((await temperature.innerText()).trim(),'关闭')
    if(height===720)await throttle.click()
    else await choose('高温通知','95 °C')
    const limit=height===720?85:95
    assert.equal(await popup.getAttribute('aria-pressed'),'true')
    assert.equal(await throttle.getAttribute('aria-pressed'),'true')
    assert.equal((await temperature.innerText()).trim(),limit+' °C')
    const rev=(await read()).revision
    await button('保存配置').click()
    await page.waitForFunction(r=>window.__bootMemory.document.revision>r,rev)
    const savedAlerts=runtime.model.normalizeBootModeDocument(await read(),seed)
    for(const mode of runtime.model.BOOT_MODE_IDS){
     const p=runtime.model.resolveBootMode(savedAlerts,mode).monitor.preferences
     assert.deepEqual([p.popupEnabled,p.cpuThrottleAlert,p.cpuTemperatureAlert,p.cpuTemperatureLimit],[true,true,true,limit],mode)
    }
    assert.equal(await page.evaluate(()=>window.__bootMemory.applyAttempts.length),0)
    if(!await editor.isVisible())await button('编辑配置').click()
    await editor.locator('[data-preview-mode="global"]').click()
    await editor.locator('[data-boot-category="monitor"]').click()
    await popup.click()
    assert.equal(await throttle.getAttribute('aria-pressed'),'false')
    assert.equal((await temperature.innerText()).trim(),'关闭')
    await button('保存配置').click()
    await page.waitForFunction(r=>window.__bootMemory.document.revision>r,savedAlerts.revision)
    const muted=runtime.model.normalizeBootModeDocument(await read(),seed)
    for(const mode of runtime.model.BOOT_MODE_IDS){
     const p=runtime.model.resolveBootMode(muted,mode).monitor.preferences
     assert.deepEqual([p.popupEnabled,p.cpuThrottleAlert,p.cpuTemperatureAlert,p.cpuTemperatureLimit],[false,true,true,limit],mode)
    }
    if(!await editor.isVisible())await button('编辑配置').click()
    await editor.locator('[data-preview-mode="xbox-steam"]').click()
    await editor.locator('[data-boot-category="monitor"]').click()
    await panel.getByRole('button',{name:'单独设置',exact:true}).click()
    for(const control of [popup,throttle,temperature])assert.equal(await control.isDisabled(),true)
    assert.equal(await throttle.getAttribute('aria-pressed'),'false')
    assert.equal((await temperature.innerText()).trim(),'关闭')
    assert.equal(await page.evaluate(()=>window.__bootMemory.applyAttempts.length),0)
    // Replay the workbench's timing and draft through the actual save/reload bridge.
    await page.goto(origin+'/')
    await page.waitForSelector('.boot-mode-cards')
    await page.evaluate(()=>window.__bootMemory.setGlobalMonitor({
     enabled:true,output:'ymcc',ymccTemplate:'A',ymcc:{scale:.75}
    }))
    const old=await read()
    await button('编辑配置').click()
    await editor.locator('[data-preview-mode="global"]').click()
    await editor.locator('[data-boot-category="monitor"]').click()
    const timing=height===720?'game-running':'game-focused'
    await choose('监控出现',height===720?'游戏开启显示':'游戏对焦显示')
    await panel.getByRole('button',{name:'B 模板',exact:true}).click()
    await button('保存配置').click()
    await page.waitForFunction(r=>window.__bootMemory.document.revision>r,old.revision)
    const opening=await page.evaluate(()=>window.__bootMemory.calls.findLast(c=>c.op==='save').openingHudTiming)
    assert.equal(opening,'always')
    const live=await runtimeBundle(dir,{inMemory:true})
    live.ports.settings.extensions.bootModes=structuredClone(old)
    live.ports.settings.rtss.monitorOutput={ymccVisibility:'always'}
    const start=await live.boot.loadBootModes({editorOnly:true})
    const draft=await read()
    draft.revision=start.document.revision
    await live.boot.saveBootModes(draft,draft.revision,undefined,start.document,opening)
    const reopened=await live.boot.loadBootModes({editorOnly:true})
    for(const id of live.model.BOOT_MODE_IDS){
     const hud=live.model.resolveBootMode(reopened.document,id).monitor.preferences
     assert.equal(hud.ymccTemplate,'B')
     assert.equal(hud.ymccVisibility,timing)
     assert.equal(hud.ymcc.visibility,timing)
    }
    await page.goto(origin+'/')
    await page.waitForSelector('.boot-mode-cards')
    await page.locator('[data-app-module="frameGeneration"] button.play:enabled').waitFor()
    await page.evaluate(()=>{
     window.__bootMemory.setCommonApps({ok:true,fixed:{steamscale:{enabled:true,token:'on'},steamcheat:{enabled:false,token:'off'}},
      custom:[{id:'steamscale',exe:'C:/fixture/legacy.exe',name:'legacy.exe',enabled:true,token:'legacy-on'},
       {id:'a',exe:'C:/fixture/dup.exe',name:'dup.exe',enabled:false,token:'a-off'},
       {id:'b',exe:'c:\\FIXTURE\\dup.exe',name:'dup.exe',enabled:true,token:'b-on'}]})
     window.dispatchEvent(new CustomEvent('ipc:steam.links.config.editCompleted',{detail:{requestId:'duplicate-fixture'}}))
    })
    const duplicates=page.locator('[data-app-module="custom"]')
    await duplicates.nth(2).waitFor()
    const conflict=duplicates.filter({hasText:'legacy.exe'})
    assert.match(await conflict.innerText(),/编号冲突，已跳过/)
    assert.equal(await conflict.locator('button[aria-pressed]').count(),0)
    await conflict.locator('button.remove').click()
    await conflict.waitFor({state:'detached'})
    const builtin=page.locator('[data-app-module="frameGeneration"]').getByRole('button',{name:'启动',exact:true})
    assert.equal(await builtin.getAttribute('aria-pressed'),'true')
    assert.equal(await duplicates.filter({hasText:'路径重复，已跳过'}).count(),2)
    assert.equal(await duplicates.locator('button[aria-pressed]').count(),0)
    await button(height===720?'移除dup.exe启动项':'移除dup.exe不启动项').click()
    const remaining=duplicates.locator('button[aria-pressed=true]')
    await remaining.waitFor()
    assert.equal(await duplicates.count(),1)
    assert.equal(await remaining.innerText(),height===720?'不启动':'启动')
    const damaged=[null,{path:12},{path:' '},{name:null,path:'C:/fixture/usable.exe',id:'first'},
     {name:'stale duplicate',path:'c:/FIXTURE/USABLE.EXE',id:'second'}]
    await page.evaluate(rows=>{
     window.__bootMemory.apps.splice(0,window.__bootMemory.apps.length,...rows)
     window.__bootRemountPower()
    },damaged)
    const list=page.locator('[data-boot-module="softwareLaunch"]')
    await list.locator('.add:enabled').click()
    await list.getByRole('button',{name:'＋ usable.exe',exact:true}).click()
    const usable=list.locator('[data-app-module="softwareLaunch"]').filter({hasText:'usable.exe'})
    await usable.getByRole('button',{name:'启动',exact:true}).click()
    await page.waitForFunction(()=>window.__bootMemory.document.global.softwareLaunch.paths.includes('C:/fixture/usable.exe'))
    assert.deepEqual(await page.evaluate(()=>window.__bootMemory.apps),damaged,'a startup edit must not repair or discard raw library rows')
    // A native custom row can shadow a grant from the old quick library.
    // Explicit OFF must survive that custom file disappearing next boot.
    const shadow=enabled=>page.evaluate(enabled=>{
     window.__bootMemory.setCommonApps({ok:true,fixed:{steamscale:{enabled:true,token:'on'},steamcheat:{enabled:false,token:'off'}},
      custom:enabled===null?[]:[{id:'shadow',name:'shadow.exe',exe:'c:\\FIXTURE\\USABLE.exe',enabled,token:'shadow-token'}]})
     window.dispatchEvent(new CustomEvent('ipc:steam.links.config.editCompleted',{detail:{requestId:'shadow-fixture'}}))
    },enabled)
    const countWrites=()=>page.evaluate(()=>window.__bootMemory.nativeCalls.filter(c=>c.op==='fixture.linkedEdit'&&c.value.id==='shadow').length)
    const initiallyEnabled=height===720
    await shadow(initiallyEnabled)
    const custom=list.locator('[data-app-module="custom"]').filter({hasText:'shadow.exe'})
    const disable=custom.getByRole('button',{name:'不启动',exact:true})
    await disable.waitFor()
    assert.equal(await disable.getAttribute('aria-pressed'),String(!initiallyEnabled))
    const beforeOff=await read()
    await page.evaluate(()=>{window.__bootMemory.failNextSave=true})
    await disable.click()
    await page.locator('.common-error').filter({hasText:'fixture save failure'}).waitFor()
    assert.equal(await countWrites(),0,'failed quick grant retirement must not toggle the native row')
    assert.deepEqual(await read(),beforeOff)
    await disable.click()
    await page.waitForFunction(r=>window.__bootMemory.document.revision===r+1,beforeOff.revision)
    await page.waitForFunction(()=>document.querySelector('[data-app-module="custom"] button[aria-pressed=true]')?.innerText==='不启动')
    const confirmedOff=await read()
    await disable.click()
    assert.deepEqual(await read(),confirmedOff,'second OFF should not create another revision')
    // KeepAlive: the native custom file disappeared without an edit notification.
    await page.evaluate(()=>window.__bootShowPower(false))
    await page.locator('[data-boot-other-route]').waitFor({state:'attached'})
    await page.evaluate(()=>{
     window.__bootMemory.setCommonApps({ok:true,fixed:{steamscale:{enabled:true,token:'on'},steamcheat:{enabled:false,token:'off'}},custom:[]})
     window.__holdCommonRead=true
     window.__bootShowPower(true)
    })
    await page.waitForFunction(()=>!!window.__releaseCommonRead)
    await disable.waitFor()
    assert.equal(await custom.locator('button:enabled').count(),0,'stale custom row must not launch, edit or delete during revalidation')
    assert.equal(await list.locator('[data-app-module="audioOptimization"] button:enabled').count(),2,'FxSound is independent of native linked files')
    await page.evaluate(()=>window.__releaseCommonRead())
    await usable.getByRole('button',{name:'启动',exact:true}).and(page.locator(':enabled')).waitFor()
    assert.equal(await custom.count(),0)
    await shadow(null)
    await usable.waitFor()
    assert.equal(await usable.getByRole('button',{name:'启动',exact:true}).getAttribute('aria-pressed'),'false','disabled custom app must not revert to the old startup grant')
    assert.equal(await countWrites(),Number(initiallyEnabled))
    assert.deepEqual(await page.evaluate(()=>window.__bootMemory.apps),damaged)
    const offDoc=await read()
    assert.deepEqual(offDoc.global.softwareLaunch.listed,beforeOff.global.softwareLaunch.listed)
    assert.deepEqual(offDoc.scenes,beforeOff.scenes)
    for(const id of live.model.BOOT_MODE_IDS)for(const grant of [true,false]){
     const a=await runtimeBundle(dir,{inMemory:true,reuseCompiled:true}),q=a.ports
     const stop=await q.startAppPowerWatch()
     try{
      q.settings.quickApps.apps=structuredClone(damaged)
      const doc=structuredClone(beforeOff)
      doc.boot=id;doc.bootEnabled=true
      Object.assign(doc.global.softwareLaunch,{timing:'scene',delay:0})
      q.settings.extensions.bootModes=doc
      if(!grant){
       const {document:opened}=await a.boot.loadBootModes({overviewOnly:true})
       const draft=structuredClone(opened)
       draft.global.softwareLaunch.paths=structuredClone(offDoc.global.softwareLaunch.paths)
       draft.global.softwareLaunch.listed=structuredClone(offDoc.global.softwareLaunch.listed)
       await a.boot.saveBootModes(draft,opened.revision,undefined,opened)
       assert.deepEqual(q.settings.quickApps.apps,damaged)
      }
      await a.boot.restoreSelectedBootMode()
      const launched=q.calls.filter(c=>c.op==='app.launch'&&c.value.path==='C:/fixture/usable.exe')
      assert.equal(launched.length,Number(grant),id+' missing custom row, original grant='+grant)
     }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse();stop()}
    }
    // An edit notification during suspend must not consume the next Ready refresh.
    const commonState=()=>page.evaluate(()=>({
     power:window.__bootMemory.commonPower(),
     reads:window.__bootMemory.nativeCalls.filter(c=>c.op==='ipc.steam.links.config.get'&&!c.value?.key).length,
     stale:document.querySelectorAll('[data-app-module="custom"] button.play:enabled').length
    }))
    await page.evaluate(()=>window.__bootMemory.switchCommonPower(false))
    await page.waitForFunction(()=>window.__bootMemory.commonPower()?.phase==='suspended',null,{timeout:3000})
    const sleeping=await commonState()
    await shadow(false)
    await shadow(true)
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
    const during=await commonState()
    await page.evaluate(()=>{
     window.__bootMemory.setCommonApps({ok:true,fixed:{steamscale:{enabled:true,token:'on'},steamcheat:{enabled:false,token:'off'}},custom:[]})
     window.__bootMemory.switchCommonPower(true)
    })
    await page.waitForFunction(()=>window.__bootMemory.commonPower()?.phase==='ready',null,{timeout:3000})
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
    const awake=await commonState()
    assert.equal(during.reads,sleeping.reads,'suspended notifications must wait for Ready')
    assert.equal(awake.reads,during.reads+1,'coalesce pending notifications into one Ready read')
    assert.equal(awake.stale,0,'removed custom program must not become launchable on resume')
    assert.equal(await custom.count(),0)
    await usable.getByRole('button',{name:'启动',exact:true}).and(page.locator(':enabled')).waitFor()
    console.log('PASS',height,'suspended notifications and Ready',sleeping.reads,during.reads,awake.reads,awake.stale)
    console.log('PASS',height,'custom OFF survives missing native row without changing the quick library')
    assert.deepEqual(errors,[])
    await page.close()
    console.log('PASS',height,'CPU re-entry, SMT conflicts, CCD retry, hybrid core split, inherited FPS ceiling, slider rollback, Decky, common launch isolation, volume, radios, shared CPU alerts, legacy HUD timing and duplicate startup recovery')
   }
  }finally{try{await session?.close()}finally{await new Promise(resolve=>server.close(resolve))}}
 })
})
