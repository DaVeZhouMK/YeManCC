import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {require,repo,workspaceChromium,launchBootBrowser,withBootBrowserScratch} from './boot_modes_fixture/harness.mjs'
import {withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs'

const ports=`
const state=window.test={value:50, writes:[],game:null,mode:'base',modes:[],reads:0}
const listeners=[],changes=[]
state.select=name=>{state.game=name?{name,pid:1,processCreated:'1',path:name}:null;listeners.forEach(fn=>fn())}
export const captureSharedPowerPublicationPermit=()=>({operationKey:'one',current:()=>true,wire:{}})
export const getSettingsGeneration=()=>1
export const getPolicyGame=()=>state.game,isPolicyGameCurrent=()=>true
export const gamePolicyKey=g=>g.name
export const subscribePolicyGameStatus=fn=>{listeners.push(fn);return ()=>{}}
export const subscribePolicyGameReadiness=()=>()=>{},onPowerSourceNotification=()=>()=>{}
export const onGameCustomConfigChanged=fn=>{changes.push(fn);return ()=>{}}
const entries={'a.exe':{enabled:true,menuBrightness:75},'b.exe':{enabled:true,menuBrightness:35}}
export const loadGameCustomConfig=async()=>({entries})
export const patchGameCustomProfile=async(game,patch)=>{Object.assign(entries[game.exe],patch);changes.forEach(fn=>fn({entries}))}
export const invoke=async(cmd,a)=>{
 if(cmd==='game.menuDisplay'){
  if(a.target){if(a.expected!==state.mode)throw Error('stale screen');state.mode=a.target;state.modes.push(a.target);return {ok:true}}
  state.reads++
  return {current:state.mode,key:'panel',angle:0,options:[{size:'1920 × 1080',hz:60,id:'base'},{size:'1280 × 720',hz:60,id:'small'},{size:'1280 × 720',hz:120,id:'fast'}]}
 }
 if(a.action==='system.volume')return {ok:true,source:'speakers',value:22}
 if('value' in a&&state.failOnce){state.failOnce=false;state.failedAt=performance.now();return {ok:false}}
 if('value' in a){state.writes.push(a.value);state.value=a.value}
 return {ok:true,value:state.value,source:'ac'}
}
export const captureKeyFeedbackPower=()=>null,sendKeyFeedback=()=>{},captureKeyFeedbackActivationPower=()=>null,captureKeyFeedbackGamepadPower=()=>null,sameKeyFeedbackScope=()=>false
export const prefs={size:100},uiText=t=>t
`
const entry=`
import {createApp} from 'vue'
import Levels from './src/components/GameMenuLevels.vue'
import {startMenuBrightness} from './src/bridge/menuBrightness'
import {startDisplay} from './src/bridge/menuDisplay'
startDisplay()
startMenuBrightness()
const app=createApp(Levels)
app.mount('#app')
window.test.hide=()=>app.unmount()
`
const {parse,compileScript}=require('vue/compiler-sfc')
const result=await require('esbuild').build({
 stdin:{contents:entry,resolveDir:repo},bundle:true,write:false,platform:'browser',
 alias:{'@':path.join(repo,'src')},define:{'process.env.NODE_ENV':'"production"'},
 plugins:[{name:'menu-ui',setup(build){
  build.onResolve({filter:/\/(ipc|powerLifecycleState|powerSource|gamePolicyTarget|gamePolicyHysteresis|settingsRepository|performanceSchedule|keyFeedback|locale\/render)$/},()=>({path:'ports',namespace:'mock'}))
  build.onResolve({filter:/InlineIcon\.vue$/},()=>({path:'placeholder',namespace:'mock'}))
  build.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:a.path==='ports'?ports:'export default {render:()=>null}',resolveDir:repo}))
  build.onLoad({filter:/\.vue$/},a=>{
   const {descriptor}=parse(fs.readFileSync(a.path,'utf8'),{filename:a.path})
   return {contents:compileScript(descriptor,{id:'brightness',inlineTemplate:true}).content,loader:'ts',resolveDir:path.dirname(a.path)}
  })
 }}]
})
await withHwinfoFixtureOutput(null,'browser',async(dir,env,measure)=>{
 const profile=path.join(dir,'session')
 fs.mkdirSync(profile)
 await withBootBrowserScratch(profile,()=>measure(profile),async()=>{
  const session=await launchBootBrowser(workspaceChromium)
  try{
   const page=await session.browser.newPage()
   page.setDefaultTimeout(3000)
   const errors=[]
   page.on('pageerror',e=>errors.push(e.message))
   await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<div id="app"></div>'}))
   await page.goto('http://localhost/')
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
   assert.deepEqual(writes.slice(-2),[63,51])
   assert.deepEqual(await page.evaluate(()=>window.test.modes),['small','fast','base','fast','base'])
   await select('a.exe')
   await page.waitForFunction(()=>window.test.value===63)
   await page.evaluate(()=>{window.test.failOnce=true;window.test.failedAt=undefined})
   await select('plain.exe')
   await page.waitForFunction(()=>window.test.value===51)
   assert.ok(await page.evaluate(()=>performance.now()-window.test.failedAt>=900))
   assert.deepEqual(await page.evaluate(()=>window.test.writes.slice(-2)),[63,51])
   assert.deepEqual(errors,[])
   console.log('PASS Vue brightness edit, cancel, game switch, pointer, unmount and exit',writes)
  }finally{await session.close()}
 })
})
