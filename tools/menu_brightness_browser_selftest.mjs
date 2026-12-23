import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {require,repo,workspaceChromium,launchBootBrowser,withBootBrowserScratch} from './boot_modes_fixture/harness.mjs'
import {withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs'

const ports=`
const state=window.test={value:50, writes:[],globalBrightness:[],game:null,mode:'base',modes:[],reads:0}
const listeners=[],changes=[],sources=[]
state.side='ac'
const values={ac:50,dc:27}
if(window.recoveredPlan){
 state.side=window.recoveredPlan.side
 state.value=values[state.side]=window.recoveredPlan.value
 state.game={name:'a.exe',pid:1,processCreated:'1',path:'a.exe'}
}
state.switchSource=side=>{
 values[state.side]=state.value
 state.side=side
 state.value=values[side]
 sources.forEach(fn=>fn())
}
state.select=name=>{state.game=name?{name,pid:1,processCreated:'1',path:name}:null;listeners.forEach(fn=>fn())}
state.publication=1
export const captureSharedPowerPublicationPermit=()=>{
 const revision=state.publication
 return {operationKey:'one',current:()=>revision===state.publication,wire:{powerPublicationRevision:revision}}
}
let generation=1
const cleared=new Set()
export const getSettingsGeneration=()=>generation
export const onSettingsCacheCleared=fn=>{cleared.add(fn);return ()=>cleared.delete(fn)}
state.invalidate=()=>{generation++;cleared.forEach(fn=>fn())}
export const getPolicyGame=()=>state.game,isPolicyGameCurrent=()=>true
export const gamePolicyKey=g=>g.name
export const subscribePolicyGameStatus=fn=>{listeners.push(fn);return ()=>{}}
export const subscribePolicyGameReadiness=()=>()=>{},onPowerSourceNotification=(phase,fn)=>{
 if(phase==='settled')sources.push(fn)
 return ()=>{}
}
export const onGameCustomConfigChanged=fn=>{changes.push(fn);return ()=>{}}
const entries={'a.exe':{enabled:true,menuBrightness:75},'b.exe':{enabled:true,menuBrightness:35}}
export const loadGameCustomConfig=async()=>{
 if(state.profilePending){state.profileFailedAt=performance.now();throw Error('profile pending')}
 return {entries}
}
export const patchGameCustomProfile=async(game,patch)=>{Object.assign(entries[game.exe],patch);changes.forEach(fn=>fn({entries}))}
export const invoke=async(cmd,a)=>{
 if(cmd==='game.menuDisplay'){
  if(a.target){if(a.expected!==state.mode)throw Error('stale screen');state.mode=a.target;state.modes.push(a.target);return {ok:true}}
  state.reads++
  if(state.failPanelOnce){state.failPanelOnce=false;state.panelFailedAt=performance.now();return null}
  return {current:state.mode,key:'panel',angle:0,options:[{size:'1920 × 1080',hz:60,id:'base'},{size:'1280 × 720',hz:60,id:'small'},{size:'1280 × 720',hz:120,id:'fast'}]}
 }
 if(a.action==='system.volume'){
  if('value' in a){
   if(a.source!=='speakers'||a.expected!==22)throw Error('stale volume')
   state.volumeWrites=(state.volumeWrites||0)+1
   return {ok:true,source:'speakers',value:a.value,...state.volumeReply}
  }
  return {ok:true,source:'speakers',value:22}
 }
 if(!('value' in a)&&state.holdLevelRead){
  state.holdLevelRead=false
  const sampled={ok:true,value:state.value,source:state.side}
  await new Promise(resolve=>state.releaseLevelRead=resolve)
  return sampled
 }
 if('value' in a&&state.failOnce){state.failOnce=false;state.failedAt=performance.now();return {ok:false}}
 if('value' in a){state.writes.push(a.value);state.value=a.value}
 if('value' in a&&state.holdExit){
  state.holdExit=false
  await new Promise(resolve=>state.releaseExit=resolve)
 }
 if('value' in a&&state.failActivate){state.failActivate=false;state.failedAt=performance.now();return {ok:false,saved:true,source:state.side,value:a.value}}
 if(a.rememberGlobalBrightness===true&&state.failPreference){state.failPreference=false;return {ok:true,source:state.side,value:a.value,preferenceSaved:false}}
 if(a.rememberGlobalBrightness===true)state.globalBrightness.push(a.value)
 return {ok:true,value:state.value,source:state.side,preferenceSaved:a.rememberGlobalBrightness===true}
}
export const captureKeyFeedbackPopupActivation=()=>null,captureKeyFeedbackAction=()=>null
export const createPopupKeyFeedback=()=>({show(){},close(){}})
export const captureKeyFeedbackPower=()=>null,sendKeyFeedback=()=>{},captureKeyFeedbackActivationPower=()=>null,captureKeyFeedbackGamepadPower=()=>null,sameKeyFeedbackScope=()=>false
export const prefs={size:100},uiText=t=>t
`
const entry=`
import {createApp} from 'vue'
import Levels from './src/components/GameMenuLevels.vue'
import {startMenuBrightness} from './src/bridge/menuBrightness'
import {startDisplay} from './src/bridge/menuDisplay'
startDisplay()
window.test.stopBrightness=startMenuBrightness()
const app=createApp(Levels)
app.mount('#app')
window.test.hide=()=>app.unmount()
window.test.reopen=()=>createApp(Levels).mount('#app')
`
const styles=[]
const {parse,compileScript,compileStyle}=require('vue/compiler-sfc')
const result=await require('esbuild').build({
 stdin:{contents:entry,resolveDir:repo},bundle:true,write:false,platform:'browser',
 alias:{'@':path.join(repo,'src')},define:{'process.env.NODE_ENV':'"production"'},
 plugins:[{name:'menu-ui',setup(build){
  build.onResolve({filter:/\/(ipc|powerLifecycleState|powerSource|gamePolicyTarget|gamePolicyHysteresis|settingsRepository|performanceSchedule|keyFeedback|locale\/render)$/},()=>({path:'ports',namespace:'mock'}))
  build.onResolve({filter:/InlineIcon\.vue$/},()=>({path:'placeholder',namespace:'mock'}))
  build.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:a.path==='ports'?ports:'export default {render:()=>null}',resolveDir:repo}))
  build.onLoad({filter:/\.vue$/},a=>{
   const {descriptor}=parse(fs.readFileSync(a.path,'utf8'),{filename:a.path})
   const id='data-v-brightness-'+path.basename(a.path,'.vue').toLowerCase()
   for(const block of descriptor.styles){
    const css=compileStyle({filename:a.path,id,scoped:block.scoped,source:block.content})
    assert.deepEqual(css.errors,[])
    styles.push(css.code)
   }
   const code=compileScript(descriptor,{id,inlineTemplate:true}).content
   return {contents:code.replace('export default','const view =')+';view.__scopeId='+JSON.stringify(id)+';export default view;',loader:'ts',resolveDir:path.dirname(a.path)}
  })
 }}]
})
await withHwinfoFixtureOutput(null,'browser',async(dir,env,measure)=>{
 const profile=path.join(dir,'session')
 fs.mkdirSync(profile)
 await withBootBrowserScratch(profile,()=>measure(profile),async()=>{
  const session=await launchBootBrowser(workspaceChromium)
  try{
   const context=await session.browser.newContext()
   const page=await context.newPage()
   page.setDefaultTimeout(3000)
   const errors=[]
   page.on('pageerror',e=>errors.push(e.message))
   await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<div id="app"></div>'}))
   await page.goto('http://localhost/')
   await page.addStyleTag({content:styles.join('\n')})
   await page.addScriptTag({content:result.outputFiles[0].text})
   const selector='[data-gp-game-row="brightness"] input'
   const input=page.locator(selector)
   const wait=async value=>page.waitForFunction(({selector,value})=>{
    const el=document.querySelector(selector)
    return el&&!el.disabled&&Number(el.value)===value&&window.test.value===value
   },{selector,value})
   const select=async name=>page.evaluate(name=>window.test.select(name),name)
   const draft=async value=>input.evaluate((el,v)=>{
    el.dispatchEvent(new CustomEvent('gp:slider-edit-start',{bubbles:true}))
    el.value=String(v);el.dispatchEvent(new Event('input',{bubbles:true}))
   },value)
   await wait(50)
   const audio=page.locator('[data-gp-game-row="volume"] input')
   for(const reply of [{ok:'false'},{source:'headphones'},{value:50},{}]){
    await page.evaluate(reply=>{window.test.volumeReply=reply},reply)
    await audio.evaluate(el=>{
     el.dispatchEvent(new CustomEvent('gp:slider-edit-start',{bubbles:true}))
     el.value='0';el.dispatchEvent(new Event('input',{bubbles:true}))
     el.dispatchEvent(new Event('change',{bubbles:true}))
    })
    if(Object.keys(reply).length){
     await page.getByText('音量 · 重试',{exact:true}).click()
     await page.waitForFunction(()=>document.querySelector('[data-gp-game-row="volume"] input')?.value==='22')
    }else await page.waitForFunction(()=>document.querySelector('[data-gp-game-row="volume"] input')?.value==='0')
   }
   assert.equal(await page.evaluate(()=>window.test.volumeWrites),4)
   assert.equal(await input.inputValue(),'50')
   console.log('PASS Y volume rejects invalid replies, source changes and wrong levels; explicit zero commits')
   // The panel stayed connected but another app changed its mode while
   // the global dropdown was open. The old click must not be persisted.
   await page.locator('[aria-label="分辨率"]').click()
   await page.evaluate(()=>{window.test.mode='small'})
   await page.getByRole('option',{name:'1920 × 1080'}).click()
   await page.getByText('显示已变化，保持当前',{exact:true}).waitFor()
   assert.deepEqual(await page.evaluate(()=>[window.test.mode,window.test.modes,
    Object.keys(localStorage).filter(k=>k.startsWith('ymcc.menu.display.v1:'))]),['small',[],[]])
   await page.locator('[aria-label="刷新率"]').click()
   await page.getByRole('option',{name:'120 Hz'}).waitFor()
   await page.keyboard.press('Escape')
   await page.evaluate(()=>{window.test.mode='base';window.test.select(null)})
   await page.waitForFunction(()=>!document.body.innerText.includes('显示已变化，保持当前'))
   await wait(50)
   console.log('PASS stale global dropdown preserves the external mode and refreshes available rates')
   await input.press('ArrowRight')
   await wait(51)
   await select('a.exe');await wait(75)
   assert.equal(await input.getAttribute('aria-label'),'专属亮度')
   await page.locator('[aria-label="分辨率"]').click()
   await page.getByRole('option',{name:'1280 × 720'}).click()
   await page.locator('[aria-label="刷新率"]').click()
   await page.getByRole('option',{name:'120 Hz'}).click()
   await page.waitForFunction(()=>window.test.mode==='fast')
   const reads=await page.evaluate(()=>window.test.reads)
   await draft(63)
   await input.dispatchEvent('change')
   await wait(63)
   assert.equal(await page.evaluate(()=>window.test.reads),reads,'brightness edit triggered display probe')
   await draft(92)
   await input.dispatchEvent('gp:slider-edit-reset')
   await input.dispatchEvent('gp:slider-edit-cancel',{bubbles:true})
   await wait(63)
   await draft(86)
   await select('b.exe');await wait(35)
   await input.dispatchEvent('change')
   await wait(35)
   const box=await input.boundingBox()
   await page.mouse.click(box.x+box.width*.8,box.y+box.height/2)
   await page.waitForFunction(()=>window.test.value>65)
   await select('a.exe');await wait(63)
   await draft(89)
   await page.evaluate(()=>{window.test.hide();window.test.failOnce=true})
   await select(null)
   await page.waitForFunction(()=>window.test.value===51)
   assert.ok(await page.evaluate(()=>performance.now()-window.test.failedAt>=900))
   const writes=await page.evaluate(()=>window.test.writes)
   assert.deepEqual(errors,[])
   assert.deepEqual(writes.slice(0,4),[51,75,63,35])
   assert.equal(writes.length,7)
   assert.deepEqual(await page.evaluate(()=>window.test.globalBrightness),[51])
   assert.deepEqual(writes.slice(-2),[63,51])
   assert.deepEqual(await page.evaluate(()=>window.test.modes),['small','fast','base','fast','base'])
   await select('a.exe')
   await page.waitForFunction(()=>window.test.value===63)
   await page.evaluate(()=>{window.test.failOnce=true;window.test.failedAt=undefined})
   await select('plain.exe')
   await page.waitForFunction(()=>window.test.value===51)
   assert.ok(await page.evaluate(()=>performance.now()-window.test.failedAt>=900))
   assert.deepEqual(await page.evaluate(()=>window.test.writes.slice(-2)),[63,51])
   await page.evaluate(()=>{window.test.failActivate=true;window.test.failedAt=undefined})
   await select('a.exe')
   await page.waitForFunction(()=>window.test.writes.slice(-2).join(',')==='63,63')
   assert.ok(await page.evaluate(()=>performance.now()-window.test.failedAt>=900))
   await select(null)
   await page.waitForFunction(()=>window.test.value===51)
   assert.deepEqual(await page.evaluate(()=>window.test.writes.slice(-3)),[63,63,51])
   // The resident owner still runs after the menu has been unmounted.
   await select('a.exe')
   await page.waitForFunction(()=>window.test.value===63)
   await page.evaluate(()=>window.test.switchSource('dc'))
   await page.waitForFunction(()=>window.test.value===63)
   const journal=()=>page.evaluate(()=>['ac','dc'].map(s=>localStorage.getItem('ymcc.menu.brightness.restore.v1:'+s)))
   assert.deepEqual(await journal(),['51','27'])
   await select(null)
   await page.waitForFunction(()=>window.test.value===27)
   assert.deepEqual(await journal(),['51',null])
   await page.evaluate(()=>window.test.switchSource('ac'))
   await page.waitForFunction(()=>window.test.value===51)
   assert.deepEqual(await journal(),[null,null])
   assert.deepEqual(await page.evaluate(()=>window.test.writes.slice(-4)),[63,63,27,51])
   console.log('PASS independent AC/DC restoration after closing the menu')
   await page.evaluate(async()=>{
    const s=window.test
    s.failActivate=true
    s.failedAt=undefined
    const count=s.writes.length
    s.select('a.exe')
    // Reopen on the next browser task, before the one-second retry. Do not
    // depend on an external polling round trip winning the race.
    await new Promise(resolve=>setTimeout(resolve,0))
    if(s.failedAt===undefined||s.writes.length!==count+1)throw Error('missing first activation failure')
    s.reopen()
   })
   await wait(63)
   assert.deepEqual(await page.evaluate(()=>window.test.writes.slice(-2)),[63,63])
   await select(null);await wait(51)
   assert.deepEqual(await journal(),[null,null])
   assert.deepEqual(await page.evaluate(()=>window.test.writes.slice(-3)),[63,63,51])
   console.log('PASS reopening Y reactivates an unconfirmed game value and restores the original on exit')
   for(const side of ['ac','dc']){
    await page.reload()
    await page.addScriptTag({content:result.outputFiles[0].text})
    await wait(50)
    if(side==='dc'){
     await page.evaluate(()=>window.test.switchSource('dc'))
     await wait(27)
    }
    const prior=side==='ac'?50:27
    const plan=await page.evaluate(async()=>{
     const s=window.test
     s.failActivate=true
     s.select('a.exe')
     await new Promise(resolve=>setTimeout(resolve,0))
     if(s.failedAt===undefined||s.writes.length!==1)throw Error('missing failed activation')
     s.stopBrightness()
     return {side:s.side,value:s.value}
    })
    assert.deepEqual(plan,{side,value:75})
    await page.reload()
    assert.deepEqual(await journal(),side==='ac'?['50',null]:[null,'27'])
    await page.evaluate(value=>{window.recoveredPlan=value},plan)
    await page.addScriptTag({content:result.outputFiles[0].text})
    await wait(75)
    assert.deepEqual(await page.evaluate(()=>window.test.writes),[75])
    await select('a.exe');await wait(75)
    await select(null);await wait(prior)
    assert.deepEqual(await page.evaluate(()=>window.test.writes),[75,prior])
    assert.deepEqual(await journal(),[null,null])
    // Display and brightness both read the same file on the game event.
    await page.evaluate(async()=>{
     const s=window.test
     s.hide();s.profilePending=true;s.select('a.exe')
     await new Promise(resolve=>setTimeout(resolve,0))
     s.profilePending=false
    })
    await page.waitForFunction(()=>window.test.value===75&&window.test.mode==='fast')
    assert.ok(await page.evaluate(()=>performance.now()-window.test.profileFailedAt>=900))
    assert.deepEqual(await journal(),side==='ac'?['50',null]:[null,'27'])
    await select(null)
    await page.waitForFunction(v=>window.test.value===v&&window.test.mode==='base',prior)
    assert.deepEqual(await page.evaluate(()=>window.test.writes),[75,prior,75,prior])
    assert.deepEqual(await page.evaluate(()=>window.test.modes.slice(-2)),['fast','base'])
    assert.deepEqual(await journal(),[null,null])
    console.log('PASS hidden Y transient profile read and exit',side)
    for(const entering of [true,false]){
     const before=await page.evaluate(entering=>{
      const s=window.test
      s.failPanelOnce=true;s.panelFailedAt=undefined
      const before=s.modes.length
      s.select(entering?'a.exe':null)
      return before
     },entering)
     const expectedMode=entering?'fast':'base'
     await page.waitForFunction(value=>!!window.test.panelFailedAt&&window.test.value===value,entering?75:prior)
     await page.evaluate(()=>{window.test.publication++})
     await page.waitForFunction(mode=>window.test.mode===mode,expectedMode)
     assert.ok(await page.evaluate(()=>performance.now()-window.test.panelFailedAt>=900))
     assert.deepEqual(await page.evaluate(n=>window.test.modes.slice(n),before),[expectedMode])
     assert.equal(await page.evaluate(()=>window.test.value),entering?75:prior)
    }
    assert.deepEqual(await journal(),[null,null])
    console.log('PASS hidden Y transient panel read across metadata update on entry and exit',side)
    await select('a.exe')
    await page.waitForFunction(()=>window.test.value===75&&window.test.mode==='fast')
    const beforeExit=await page.evaluate(()=>{
     const s=window.test
     s.failOnce=true;s.failedAt=undefined
     const count=s.writes.length
     s.select(null)
     return count
    })
    await page.waitForFunction(()=>!!window.test.failedAt&&window.test.mode==='base')
    await page.evaluate(()=>{window.test.publication++})
    await page.waitForFunction(value=>window.test.value===value,prior)
    assert.deepEqual(await page.evaluate(n=>window.test.writes.slice(n),beforeExit),[prior])
    assert.deepEqual(await journal(),[null,null])
    console.log('PASS hidden Y exit restore across metadata update',side)
    await select('a.exe')
    await page.waitForFunction(()=>window.test.value===75&&window.test.mode==='fast')
    const beforeFault=await page.evaluate(side=>{
     const s=window.test,original=Storage.prototype.getItem
     let reads=0
     Storage.prototype.getItem=function(key){
      if(this===localStorage&&key==='ymcc.menu.brightness.restore.v1:'+side&&++reads===(side==='ac'?1:2)){
       Storage.prototype.getItem=original
       s.storageFailedAt=performance.now()
       throw new Error('fixture: transient journal access')
      }
      return original.call(this,key)
     }
     const count=s.writes.length
     s.select(null)
     return count
    },side)
    await page.waitForFunction(v=>window.test.storageFailedAt&&window.test.value===v&&window.test.mode==='base',prior)
    assert.ok(await page.evaluate(()=>performance.now()-window.test.storageFailedAt>=900))
    assert.deepEqual(await page.evaluate(n=>window.test.writes.slice(n),beforeFault),[prior])
    assert.deepEqual(await journal(),[null,null])
    console.log('PASS hidden Y exit recovers after transient journal read failure',side)
    const peer=await page.context().newPage()
    try{
     await peer.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<div></div>'}))
     await peer.goto('http://localhost/')
     await select('a.exe')
     await page.waitForFunction(()=>window.test.value===75)
     const from=await page.evaluate(()=>{
      const s=window.test;s.holdExit=true;s.select(null);return s.writes.length
     })
     await page.waitForFunction(()=>!!window.test.releaseExit)
     await peer.evaluate(side=>localStorage.setItem('ymcc.menu.brightness.restore.v1:'+side,'67'),side)
     await page.evaluate(()=>window.test.releaseExit())
     await page.waitForFunction(()=>window.test.value===67)
     assert.deepEqual(await page.evaluate(n=>window.test.writes.slice(n),from),[prior,67])
     assert.deepEqual(await journal(),[null,null])
     console.log('PASS peer global brightness change during exit survives the stale reply',side)
    }finally{await peer.close()}
    await select('a.exe')
    await page.waitForFunction(()=>window.test.value===75)
    await page.evaluate(side=>{
     const original=Storage.prototype.removeItem
     Storage.prototype.removeItem=function(key){
      if(key==='ymcc.menu.brightness.restore.v1:'+side)throw Error('fixture removal unavailable')
      return original.call(this,key)
     }
     window.test.select(null)
    },side)
    await page.waitForFunction(side=>window.test.value===67&&
     localStorage.getItem('ymcc.menu.brightness.restore.v1:'+side)!=='67',side)
    await page.reload()
    await page.addScriptTag({content:result.outputFiles[0].text})
    await wait(50)
    if(side==='dc'){
     await page.evaluate(()=>window.test.switchSource('dc'))
     await wait(27)
    }
    assert.deepEqual(await page.evaluate(()=>window.test.writes),[])
    await select('a.exe');await wait(75)
    await select(null);await wait(prior)
    assert.deepEqual(await page.evaluate(()=>window.test.writes),[75,prior])
    assert.deepEqual(await journal(),[null,null])
    console.log('PASS completed restore survives a browser reload after storage removal failure',side)
   }
   console.log('PASS page reload with existing game brightness and independent AC/DC journals')
   await page.reload()
   await page.addStyleTag({content:styles.join('\n')})
   await page.addScriptTag({content:result.outputFiles[0].text})
   await wait(50)
   await input.press('ArrowLeft')
   await wait(49)
   await page.evaluate(()=>{window.test.failPreference=true})
   await input.press('ArrowRight')
   await page.getByRole('button',{name:'亮度 · 重试'}).click()
   await wait(50)
   assert.deepEqual(await page.evaluate(()=>window.test.globalBrightness),[49])
   await input.click()
   await page.waitForFunction(()=>window.test.globalBrightness.length===2)
   assert.deepEqual(await page.evaluate(()=>window.test.globalBrightness),[49,50])
   assert.deepEqual(await page.evaluate(()=>window.test.writes),[49,50,50])
   console.log('PASS global brightness retry at the same slider position after partial save')
   await draft(19)
   await input.evaluate(el=>{
    window.test.invalidate()
    el.dispatchEvent(new Event('change',{bubbles:true}))
   })
   await page.getByRole('button',{name:'亮度 · 重试'}).click()
   await wait(50)
   assert.deepEqual(await page.evaluate(()=>window.test.globalBrightness),[49,50])
   await input.press('ArrowRight')
   await wait(51)
   assert.deepEqual(await page.evaluate(()=>window.test.globalBrightness),[49,50,51])
   console.log('PASS stale global brightness draft retired and fresh edit accepted after reset')
   const otherWindow=await context.newPage()
   try{
    await otherWindow.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<div></div>'}))
    await otherWindow.goto('http://localhost/')
    for(const side of ['ac','dc']){
     const base=await page.evaluate(side=>{const s=window.test;s.switchSource(side);return s.value},side)
     await wait(base)
     await select('a.exe');await wait(75)
     const damaged=side==='ac'?'1e-400':'100.000000000000001'
     const key='ymcc.menu.brightness.restore.v1:'+side
     const activeWrites=await page.evaluate(()=>[...window.test.writes])
     await otherWindow.evaluate(([key,value])=>localStorage.setItem(key,value),[key,damaged])
     await select(null)
     await page.getByRole('button',{name:'亮度 · 重试'}).waitFor()
     assert.deepEqual(await page.evaluate(()=>window.test.writes),activeWrites)
     assert.equal(await otherWindow.evaluate(key=>localStorage.getItem(key),key),damaged)
     await otherWindow.evaluate(([key,value])=>localStorage.setItem(key,value),[key,String(base)])
     await page.getByRole('button',{name:'亮度 · 重试'}).click()
     await wait(base)
     assert.deepEqual(await journal(),[null,null])
     assert.deepEqual(await page.evaluate(()=>window.test.writes),[...activeWrites,base])
     console.log('PASS game exit ignores rounded journal and restores only a repaired value',side)
     const before=await page.evaluate(()=>[...window.test.writes])
     await draft(19)
     await otherWindow.evaluate(side=>localStorage.setItem('ymcc.menu.brightness.restore.v1:'+side,'0'),side)
     await input.evaluate(el=>el.dispatchEvent(new Event('change',{bubbles:true})))
     await page.getByRole('button',{name:'亮度 · 重试'}).waitFor()
     assert.deepEqual(await journal(),side==='ac'?['0',null]:[null,'0'])
     assert.deepEqual(await page.evaluate(()=>window.test.writes),before)
     await page.getByRole('button',{name:'亮度 · 重试'}).click()
     await wait(0)
     assert.deepEqual(await journal(),[null,null])
     assert.deepEqual(await page.evaluate(()=>window.test.writes),[...before,0])
     console.log('PASS peer zero restore wins against an open global slider',side)
     await otherWindow.evaluate(side=>localStorage.setItem('ymcc.menu.brightness.restore.v1:'+side,'0'),side)
     await page.evaluate(()=>{
      const s=window.test
      s.releaseLevelRead=undefined;s.value=75;s.holdLevelRead=true;s.select('a.exe')
     })
     await page.waitForFunction(()=>!!window.test.releaseLevelRead)
     await otherWindow.evaluate(side=>localStorage.removeItem('ymcc.menu.brightness.restore.v1:'+side),side)
     await page.evaluate(()=>{window.test.value=0;window.test.releaseLevelRead()})
     await wait(75)
     assert.deepEqual(await journal(),side==='ac'?['0',null]:[null,'0'])
     await select(null);await wait(0)
     assert.deepEqual(await journal(),[null,null])
     assert.deepEqual(await page.evaluate(()=>window.test.writes),[...before,0,75,0])
     console.log('PASS peer restoration during a stale game-entry read',side)
    }
   }finally{await otherWindow.close()}
   assert.deepEqual(errors,[])
   console.log('PASS Vue brightness edit, cancel, game switch, pointer, unmount and exit',writes)
  }finally{await session.close()}
 })
})
