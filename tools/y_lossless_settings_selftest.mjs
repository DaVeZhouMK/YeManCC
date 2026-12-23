// Exercise same-target Y/Decky settings races with production menu handlers.
// Local storage, application actions, power and native startup edits are memory only.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import ts from 'typescript'
import {parse} from 'vue/compiler-sfc'
import {build} from 'esbuild'

const component=fs.readFileSync('src/components/GameQuickActions.vue','utf8')
const script=parse(component).descriptor.scriptSetup.content
const tree=ts.createSourceFile('menu.ts',script,ts.ScriptTarget.Latest,true)
const handlers=tree.statements.filter(n=>ts.isFunctionDeclaration(n)&&['openSettings','manageSettings','closeLosslessMenu','onLosslessMenuAction','runLosslessScaling'].includes(n.name?.text))
assert.equal(handlers.length,5)
const dialog=parse(fs.readFileSync('src/components/GameLosslessSettings.vue','utf8')).descriptor.scriptSetup.content
const dialogTree=ts.createSourceFile('dialog.ts',dialog,ts.ScriptTarget.Latest,true)
const apply=dialogTree.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='apply')
assert(apply)
const {outputFiles}=await build({stdin:{resolveDir:process.cwd(),loader:'ts',contents:`
 import {gameFrameSetting,ySettings,saveYSettings,yDefaults,captureYSettings} from './src/components/yLosslessOptions'
 import {applyYSettings} from './src/components/applyYSettings'
 export {gameFrameSetting,ySettings,saveYSettings,yDefaults,applyYSettings,captureYSettings}
 export function submitDialog(ports){
  const {props,draft,config,selection,fileChoice,boot,current,emit,error}=ports
  const busy={value:false},readingBoot={value:false},owns=()=>true,read=new AbortController(),feedback={close(){}}
  ${apply.getText(dialogTree)}
  return apply()
 }
 export function menu(ports){
  const document={activeElement:null,body:{}},nextTick=async()=>{}
  const {getSettingsGeneration=()=>1,losslessMenu,isGameStatusCurrent=()=>true,captureSharedPowerPublicationPermit,captureKeyFeedbackPopupActivation,props,targetGame,disabledForAction,
   savedSettings,settings,isTargetCurrent,tryAcquireQuickAction,losslessReading,losslessState,ensureTarget,status,
   setLosslessScalingEnabled,removeLosslessGameProfile,assertActionTarget,isActionTargetCurrent,refreshLosslessState}=ports
  const targetEpoch=1,taskViewSessionEpoch=1,disposed=false,busy={value:false}
  ${handlers.map(n=>n.getText(tree)).join('\n')}
  return {openSettings,manageSettings,onLosslessMenuAction,runLosslessScaling}
 }`},alias:{'@/bridge/losslessProfiles':'./src/bridge/losslessProfiles'},bundle:true,write:false,format:'cjs',external:['@/bridge/steamLinkedConfig']})
const disk=new Map()
const storage={getItem:k=>disk.get(k)??null,setItem:(k,v)=>disk.set(k,v),removeItem:k=>disk.delete(k)}
const mod={exports:{}}
let duringBoot,edits=0,readLinked,reads=0
const editSteamLinkedConfig=async(base,patch)=>{
 ++edits
 duringBoot?.()
 return {config:{fixed:{steamscale:{enabled:patch.enabled}}}}
}
new Function('module','require','localStorage',outputFiles[0].text)(mod,k=>{
 assert.equal(k,'@/bridge/steamLinkedConfig')
 return {editSteamLinkedConfig,readSteamLinkedConfig:signal=>readLinked(signal)}
},storage)
const {menu,ySettings,saveYSettings,yDefaults,applyYSettings}=mod.exports
const permit={wire:{powerScope:[1,0,1],powerPublicationRevision:1},current:()=>true}
const path='D:/Games/Test.exe'
const game={path,pid:123,processCreated:'1234'}
const initial={...yDefaults,multiplier:2},peer={...yDefaults,multiplier:3},latest={...yDefaults,multiplier:4}
const fixed='<FrameGeneration>LSFG4</FrameGeneration><LSFG3Mode1>FIXED</LSFG3Mode1><LSFG3Multiplier>4</LSFG3Multiplier>'
assert.equal(mod.exports.gameFrameSetting(fixed),'LSFG 4.0 · 4×')
assert.equal(mod.exports.gameFrameSetting(fixed.replace('>4<','>2<')),'LSFG 4.0 · 2×')
assert.equal(mod.exports.gameFrameSetting(fixed.replace('FIXED','ADAPTIVE')),'LSFG 4.0 · 自适应')
assert.equal(mod.exports.gameFrameSetting(undefined),'')
for(const enabled of [true,false])for(const kind of ['boot','file','both','picture-and-boot']){
 disk.clear();edits=0;duringBoot=undefined
 saveYSettings('',initial)
 const preset=mod.exports.captureYSettings(path)
 const base={fixed:{steamscale:{enabled,token:'prior'}}}
 let file='auto',saved=0
 readLinked=async()=>base
 const error={value:''}
 await mod.exports.submitDialog({
  props:{path,permit,initial:preset.value},draft:{value:kind==='picture-and-boot'?latest:initial},config:{value:base},
  selection:{value:file,save:value=>{file=value}},fileChoice:{value:['both','file'].includes(kind)?'steam':'auto'},
  boot:{value:kind==='file'?enabled:!enabled},current:preset.current,error,emit:event=>{if(event==='saved')saved++}
 })
 assert.equal(error.value,'')
 assert.equal(saved,1)
 assert.equal(edits,kind==='file'?0:1)
 assert.equal(file,['both','file'].includes(kind)?'steam':'auto')
 saveYSettings('',peer)
 assert.deepEqual(ySettings(path),kind==='picture-and-boot'?latest:peer)
 console.log('PASS Y dialog preset ownership',kind,enabled)
}
disk.clear();edits=0
const failures=[]
for(const bad of [undefined,'','   '])for(const mode of ['on','off','remove']){
 const targetGame={value:{...game,path:bad}}
 const calls=[]
 const {runLosslessScaling}=menu({
  props:{open:true},targetGame,disabledForAction:{value:false},losslessReading:{value:false},
  losslessState:{value:{profile:{},controlAvailable:true}},tryAcquireQuickAction:()=>()=>calls.push('release'),
  ensureTarget:async()=>{calls.push('lock');return game},isActionTargetCurrent:()=>true,
  assertActionTarget(){},status(){},refreshLosslessState:async()=>{},
  setLosslessScalingEnabled:async()=>{calls.push('apply');return {}},
  removeLosslessGameProfile:async()=>{calls.push('remove');return {}}
 })
 await runLosslessScaling(mode,null,permit)
 assert.deepEqual(calls,['release'])
 console.log('PASS missing game path stops action',String(bad),mode)
}
for(const kind of ['open','stale','during','launch','remove','normal-remove','unrelated','fallback','inherited-to-explicit','remove-new-explicit','global-with-local','remove-lock']){
 try{
  disk.clear();edits=0;duringBoot=undefined
  const selected=['fallback','inherited-to-explicit','remove-new-explicit'].includes(kind)?'':path
  saveYSettings(selected,initial)
  const savedSettings={value:ySettings(path)},settings={value:null}
  const options=[]
  const {openSettings,runLosslessScaling}=menu({
   savedSettings,settings,captureSharedPowerPublicationPermit:()=>permit,captureKeyFeedbackPopupActivation:()=>null,
   props:{open:true},targetGame:{value:game},disabledForAction:{value:false},isTargetCurrent:()=>true,
   tryAcquireQuickAction:()=>()=>{},losslessReading:{value:false},losslessState:{value:{controlAvailable:true,profile:{}}},
   ensureTarget:async()=>{if(kind==='remove-lock')saveYSettings(path,peer);return game},status(){},assertActionTarget(){},isActionTargetCurrent:()=>true,refreshLosslessState:async()=>{},
   setLosslessScalingEnabled:async(_,enabled,checkpoint)=>{options.push(checkpoint.yOptions);return {confirmed:true}},
   removeLosslessGameProfile:async()=>{options.push('remove');if(kind==='remove')saveYSettings(path,peer);if(kind==='remove-new-explicit')saveYSettings(path,initial);return {confirmed:true}}
  })
  if(kind==='open'||kind==='launch')saveYSettings(path,peer)
  if(kind==='launch'){
   await runLosslessScaling('on',null,permit)
   assert.deepEqual(options,[peer])
  }else if(kind==='remove-lock'){
   await runLosslessScaling('remove',null,permit)
   assert.deepEqual(options,[])
   assert.deepEqual(ySettings(path),peer)
  }else if(kind==='remove'||kind==='normal-remove'||kind==='remove-new-explicit'){
   await runLosslessScaling('remove',null,permit)
   if(kind==='remove-new-explicit')saveYSettings('',null)
   assert.deepEqual(ySettings(path),kind==='remove'?peer:kind==='remove-new-explicit'?initial:undefined)
  }else{
   openSettings({})
   if(kind==='open')assert.deepEqual(savedSettings.value,peer)
   else{
    if(kind==='stale'||kind==='fallback')saveYSettings(selected,peer)
    if(kind==='during')duringBoot=()=>saveYSettings(path,peer)
    if(kind==='unrelated')saveYSettings('D:/Other.exe',peer)
    if(kind==='inherited-to-explicit')saveYSettings(path,initial)
    if(kind==='global-with-local')saveYSettings('',peer)
    const valid=kind==='unrelated'||kind==='global-with-local'
    const action=applyYSettings(path,latest,{fixed:{steamscale:{enabled:false,token:'off'}}},true,permit,settings.value.current,new AbortController().signal)
    if(valid)await action
    else await assert.rejects(action,/状态已变化/)
    assert.equal(edits,Number(kind==='during'||valid))
    assert.deepEqual(ySettings(path),valid?latest:kind==='inherited-to-explicit'?initial:peer)
   }
  }
  console.log('PASS',kind)
 }catch(e){failures.push(kind);console.error(kind,e.message)}
}
assert.deepEqual(failures,[])
for(const kind of ['missing','empty','spaces','unready','retired','global']){
 disk.clear();edits=0
 saveYSettings('',initial)
 const settings={value:null}
 const target=kind==='missing'?{pid:123,processCreated:'1234'}:
  kind==='empty'||kind==='spaces'?{...game,path:kind==='empty'?'':'   '}:null
 let ready=kind!=='unready'
 const {openSettings}=menu({
  savedSettings:{value:undefined},settings,captureSharedPowerPublicationPermit:()=>permit,captureKeyFeedbackPopupActivation:()=>null,
  props:{open:true},targetGame:{value:target},disabledForAction:{value:false},isTargetCurrent:()=>true,isGameStatusCurrent:()=>ready,status(){}
 })
 openSettings({})
 if(kind==='retired')ready=false
 if(settings.value){
  const work=applyYSettings(settings.value.path,latest,{fixed:{steamscale:{enabled:false,token:'off'}}},true,permit,settings.value.current,new AbortController().signal)
  if(kind==='global')await work
  else await assert.rejects(work,/状态已变化/)
 }
 assert.equal(edits,kind==='global'?1:0)
 assert.deepEqual(ySettings(''),kind==='global'?latest:initial)
 console.log('PASS target source',kind)
}
disk.clear()
saveYSettings('',initial)
const read=storage.getItem
storage.getItem=k=>{if(k.endsWith('.exe'))throw Error('read unavailable');return read(k)}
const unknown=mod.exports.captureYSettings(path)
assert.deepEqual(unknown.value,initial)
assert.equal(unknown.current(),false)
storage.getItem=read
assert.equal(unknown.current(),false,'late recovery cannot renew an unreadable source')
const inherited=mod.exports.captureYSettings(path)
assert.equal(inherited.current('d:/games/TEST.EXE'),true)
assert.equal(inherited.current('D:/Games/other.exe'),false)
assert.equal(inherited.current(''),false)
saveYSettings(path,initial)
assert.equal(inherited.current(),false)
assert.equal(mod.exports.captureYSettings('').current(),true)
console.log('PASS unavailable game key allows read-only fallback; normalized path and game/global ownership')
// The boot switch is shared with the four-mode editor and can change
// independently of both the active game and its Y preset.
for(const enabled of [false,true])for(const scope of ['',path]){
 for(const fault of ['opposite','replaced','unreadable','aborted','retired','peer','current','no-control']){
  const base={fixed:{steamscale:{enabled,token:'opening'}}}
  const source=fault==='no-control'?null:base
  const abort=new AbortController()
  let active=true
  disk.clear();edits=0;duringBoot=undefined;reads=0
  saveYSettings(scope,initial)
  const preset=mod.exports.captureYSettings(scope)
  readLinked=async signal=>{
   ++reads
   assert.equal(signal,abort.signal)
   if(fault==='aborted')abort.abort()
   if(fault==='retired')active=false
   if(fault==='peer')saveYSettings(scope,peer)
   if(fault==='unreadable')return null
   return {fixed:{steamscale:{enabled:fault==='opposite'?!enabled:enabled,token:fault==='replaced'?'other':'opening'}}}
  }
  const work=applyYSettings(scope,latest,source,source?enabled:null,permit,()=>active&&preset.current(),abort.signal)
  const valid=['current','no-control'].includes(fault)
  if(valid)await work
  else await assert.rejects(work,/开机联动|状态已变化/)
  assert.equal(edits,0)
  assert.equal(reads,Number(!!source))
  assert.deepEqual(ySettings(scope),valid?latest:fault==='peer'?peer:initial)
  console.log('PASS shared boot',enabled,scope?'game':'global',fault)
 }
}

// Content equality cannot prove ownership across a settings reset. Include
// empty presets, same-byte replacements and the nested management dialog.
for(const kind of ['empty','same','during-boot','same-boot','manage-reset','manage-peer','manage-ok','lock-on','lock-off','lock-remove','late-remove']){
 for(const scope of (['empty','same','during-boot','same-boot'].includes(kind)?['',path]:[path])){
  disk.clear();edits=reads=0;duringBoot=undefined
  if(kind!=='empty')saveYSettings(scope,initial)
  let generation=1,actions=0,releases=0
  const settings={value:null},losslessMenu={value:null}
  const handlers=menu({
   getSettingsGeneration:()=>generation,settings,losslessMenu,savedSettings:{value:undefined},
   captureSharedPowerPublicationPermit:()=>permit,captureKeyFeedbackPopupActivation:()=>null,
   props:{open:true},targetGame:{value:scope?game:null},disabledForAction:{value:false},isTargetCurrent:()=>true,
   losslessReading:{value:false},losslessState:{value:{controlAvailable:true,profile:{}}},
   tryAcquireQuickAction:()=>()=>releases++,status(){},assertActionTarget(){},isActionTargetCurrent:()=>true,
   ensureTarget:async()=>{if(kind.startsWith('lock-'))generation++;return game},refreshLosslessState:async()=>{},
   setLosslessScalingEnabled:async()=>{actions++;return {confirmed:true}},
   removeLosslessGameProfile:async()=>{actions++;if(kind==='late-remove')generation++;return {confirmed:true}}
  })
  if(kind.startsWith('lock-')||kind==='late-remove'){
   await handlers.runLosslessScaling(kind==='late-remove'?'remove':kind.slice(5),null,permit)
   assert.equal(actions,Number(kind==='late-remove'),kind)
   assert.equal(releases,1);assert.deepEqual(ySettings(path),initial,kind)
  }else{
   handlers.openSettings({})
   assert.ok(settings.value)
   if(kind.startsWith('manage-')){
    handlers.manageSettings({})
    assert.ok(losslessMenu.value)
    if(kind==='manage-reset')generation++
    if(kind==='manage-peer')saveYSettings(path,peer)
    await handlers.onLosslessMenuAction('remove',null)
    assert.equal(actions,Number(kind==='manage-ok'),kind)
    assert.deepEqual(ySettings(path),kind==='manage-ok'?undefined:kind==='manage-peer'?peer:initial)
   }else{
    const config={fixed:{steamscale:{enabled:false,token:'off'}}}
    if(kind==='during-boot')duringBoot=()=>generation++
    else if(kind==='same-boot')readLinked=async()=>{reads++;generation++;return config}
    else generation++
    const action=applyYSettings(scope,latest,config,kind!=='same-boot',permit,settings.value.current,new AbortController().signal)
    await assert.rejects(action,/状态已变化/,kind)
    assert.equal(edits,Number(kind==='during-boot'),kind)
    assert.equal(reads,Number(kind==='same-boot'),kind)
    assert.deepEqual(ySettings(scope),kind==='empty'?undefined:initial,kind)
   }
  }
  console.log('PASS reset ownership',kind,scope?'game':'global')
 }
}
