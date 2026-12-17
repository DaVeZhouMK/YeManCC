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
    const fields=[['optimization','frameGeneration','小黄鸭开机联动','不启动','启动'],['steam','steamDecky','Decky 开机操作','停用','启用']]
    const unset='未设置（开机跳过）'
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
     const before=await read()
     await button('保存预设').click()
     await page.waitForFunction(revision=>window.__bootMemory.document.revision>revision,before.revision)
     const saved=await read()
     const doc=runtime.model.normalizeBootModeDocument(saved,seed)
     for(const id of runtime.model.BOOT_MODE_IDS){
      const resolved=runtime.model.resolveBootMode(doc,id)
      for(const [,field] of fields)assert.equal(resolved[field].enabled,value)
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
        await article.getByRole('button',{name:own?'模式单独设置':'跟随全局',exact:true}).click()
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
       await button('保存预设').click()
       await page.waitForFunction(r=>window.__bootMemory.document.revision>r,revision)
       const current=runtime.model.normalizeBootModeDocument(await read(),seed)
       for(const id of runtime.model.BOOT_MODE_IDS)for(const [,field] of fields)
        assert.equal(runtime.model.resolveBootMode(current,id)[field].enabled,own&&id==='xbox-steam'?null:true)
       if(await editor.isVisible())await editor.locator('[data-boot-close]').click()
       await editor.waitFor({state:'hidden'})
      }
     }
    }
    assert.deepEqual(errors,[])
    await page.close()
    console.log('PASS',height,'Decky and Lossless Scaling, four modes, unset/off/on')
   }
  }finally{try{await session?.close()}finally{await new Promise(resolve=>server.close(resolve))}}
 })
})
