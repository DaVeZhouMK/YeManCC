import {display,shell,windowApi,type DisplayTopology} from './api'
import {refreshOpenDisplay} from './menuDisplay'
import {getPolicyGame,isPolicyGameCurrent,refreshPolicyGameStrict} from './gamePolicyTarget'
import {gameMirrorIdentity} from './deckyGameActions'
import {closeGame} from './gameproc'
import {captureTaskBatchPower,launchSteamAddon} from './yeman'
import {tryAcquireQuickAction} from './quickActionLock'
import {SCREEN_DOWNLOAD_PATH} from './quickAppDefaults'
import {menuTool,scheduleCapture} from './gameMenuTools'
import {getSettingsGeneration,getSettingsRecoveryState,readSettingsSection,loadScopedSettings} from './settingsRepository'
import {quickAppIconKind,quickAppIconVariant} from './quickAppIcons'
import {loadGameCustomConfig,onGameCustomConfigChanged,setGameCustomAutoMemory} from './performanceSchedule'
import {readSteamLinkedConfig} from './steamLinkedConfig'
import {captureYSettings,yDefaults,yLosslessRows} from '../components/yLosslessOptions'
import {captureLsFileChoice,lsFileChoices,losslessVersionLabel} from './quickapp'
import {applyYSettings} from '../components/applyYSettings'
import type {MenuScope,MenuView,MenuRow} from './deckyMenuPage'

// Handheld wording for the same four QuickApp display.setTopology actions.
// Keep this independent of game.menuDisplay: extended desktops have no
// single-screen resolution lease, but must still be able to switch back.
const topologyOptions=[
 {value:'internal',label:'仅显示本机'},{value:'external',label:'仅显示外接'},
 {value:'clone',label:'同时显示'},{value:'extend',label:'扩展模式'}
] as const satisfies readonly {value:DisplayTopology;label:string}[]

function menuPeer({connection,runId,connectionRevision}:MenuScope['peer']){
 return {connection,runId,connectionRevision}
}


// Only this YMCC view owns paths. Decky receives presentation and a row key,
// never a command line, path, file icon or an editor for the shared library.
type AppEntry={path:string;name:string}
function appEntries(raw:unknown):AppEntry[]{
 const list=Array.isArray(raw)?raw:(raw as {apps?:unknown})?.apps
 if(!Array.isArray(list))throw Error('QUICK_APPS_UNAVAILABLE')
 const apps:AppEntry[]=[]
 for(const item of list){
  const path=typeof item?.path==='string'?item.path.trim():''
  if(!path)continue
  const name=typeof item.name==='string'&&item.name.trim()?item.name:path.split(/[\\/]/).pop()||''
  apps.push({path,name})
 }
 return apps
}
const appsPerPage=24
type AppsRead={generation:number;offset:number;items?:AppEntry[]|null;ready:Promise<void>}
const appSources=new WeakMap<MenuScope,AppsRead>()
function appSource(scope:MenuScope){
 const generation=getSettingsGeneration(),previous=appSources.get(scope)
 if(previous?.generation===generation)return previous
 const source:AppsRead={generation,offset:0,ready:readSettingsSection('quickApps').then(settings=>{
  if(!scope.current()||generation!==getSettingsGeneration()||getSettingsRecoveryState().status!=='ready')throw Error()
  source.items=appEntries(settings.apps)
 }).catch(()=>{source.items=null})}
 appSources.set(scope,source)
 return source
}
function appRows(items:AppsRead['items'],offset:number):MenuRow[]{
 if(!items?.length)return [{id:'appsStatus',disabled:true,label:items===undefined?'正在读取快捷应用…':items===null?'快捷应用未就绪':'暂无快捷应用'}]
 // Keep the shared reply inside the broker's 64 KiB frame even for long names.
 const rows:MenuRow[]=items.slice(offset,offset+appsPerPage).map((app,index)=>({
  id:'app:'+(offset+index),label:Array.from(app.name.replace(/\.exe$/i,'')||'应用').slice(0,96).join(''),
  appIcon:quickAppIconKind(app)+'-'+quickAppIconVariant(app)
 }))
 if(items.length>appsPerPage)rows.push(
  {id:'appsPrev',label:'上一页',disabled:offset===0},
  {id:'appsNext',label:'下一页',disabled:offset+appsPerPage>=items.length})
 return rows
}
async function launchApp(scope:MenuScope,source:AppsRead,key:string){
 const app=source.items?.[Number(key.slice(4))]
 const current=()=>scope.current()&&appSources.get(scope)===source&&source.generation===getSettingsGeneration()
 const check=()=>{if(!current())throw Error('QUICK_APPS_RETIRED')}
 if(!app||!current())throw Error()
 const release=tryAcquireQuickAction('decky-quick-app')
 if(!release)throw Error()
 let dispatched=false
 try{
  const saved=await loadScopedSettings({...scope.power.wire,signal:scope.signal,check})
  check()
  if(!appEntries(saved.quickApps.apps).some(item=>item.path===app.path&&item.name===app.name)){
   appSources.delete(scope)
   return {notice:'快捷应用已变化，请重新选择'}
  }
  const power=captureTaskBatchPower(scope.signal,undefined,{wire:scope.power.wire,current})
  if(!await launchSteamAddon(app.path,{userInitiated:true,power,isCurrent:current,onNativeDispatch:()=>{dispatched=true}}))throw Error()
  return {close:true}
 }catch(error){
  if(dispatched)return {notice:'启动请求已发出，后续状态未确认'}
  throw error
 }finally{release()}
}

let switchSequence=0
// A successful Shell call from behind Steam can still leave Task View invisible.
// Borrow the Y menu's foreground and use its one-use handover, never a second toggle.
async function switchPrograms({current,power,signal,peer}:MenuScope){
 const release=tryAcquireQuickAction('decky-switch-program')
 if(!release)throw Error()
 try{
  const before=await windowApi.getState(signal)
  if(!current())throw Error()
  if(!before.foreground){
   const present={...power.wire,deckySwitch:menuPeer(peer),requestedAtUnixMs:Date.now()}
   if(!await windowApi.show(present)||!current())throw Error()
   const shown=await windowApi.getState(signal)
   if(!current())throw Error()
   if(!shown.foreground||!shown.visible||shown.minimized){
    // Only undo our own presentation, never minimize a previously open YMCC.
    if((!before.visible||before.minimized)&&shown.visible&&!shown.minimized)await windowApi.minimize(power.wire)
    return {notice:'未能取得前台，未切换程序。请从 YMCC 的 Y 菜单重试'}
   }
  }
  const handover={...power.wire,diagnosticAction:'game-recognition-switch-program' as const,
   diagnosticActionId:'decky-switch:'+Date.now().toString(36)+':'+(++switchSequence).toString(36),
   requestedAtUnixMs:Date.now()}
  // If Shell rejects a borrowed presentation, put it away without
  // issuing a second switch or touching an already-open YMCC window.
  const accepted=await shell.taskViewWithEvidence(handover,signal).catch(()=>false)
  if(!accepted){
   if(current()&&(!before.visible||before.minimized))await windowApi.minimize(power.wire)
   throw Error()
  }
  if(!current())throw Error()
  if(!await windowApi.minimizeWithEvidence(handover,signal))return {notice:'已请求切换程序，但 YMCC 未能收起'}
  return {close:true}
 }finally{release()}
}

export async function projectQuickMenu(scope:MenuScope,pane:string):Promise<MenuView>{
 const {current,power,signal,peer}=scope
 const generation=getSettingsGeneration(),game=getPolicyGame()
 const identity=gameMirrorIdentity(game)
 const owns=()=>current()&&isPolicyGameCurrent()&&generation===getSettingsGeneration()&&
  peer.request.identity===identity&&gameMirrorIdentity(getPolicyGame())===identity
 const check=()=>{if(!owns())throw Error('游戏已变化')}
 const target=!!game?.processCreated&&!!game?.pid&&owns()

 if(pane==='lossless'){
  check()
  // Missing executable information is not permission to edit global defaults.
  if(game&&!game.path?.trim())return {rows:[],notice:'游戏路径未确认，请稍后重试',async act(){throw Error('游戏路径未确认')}}
  const path=game?.path||''
  const preset=captureYSettings(path),initial=preset.value??yDefaults
  const selection=captureLsFileChoice()
  const [linked,version]=await Promise.all([readSteamLinkedConfig(signal).catch(()=>null),
   losslessVersionLabel(check).catch(()=>'启动版本 · 未识别')])
  check()
  const config=linked&&linked!=='pending'&&linked.fixed.steamscale.token?linked:null
  const rows:MenuRow[]=yLosslessRows.map(r=>({id:r.key,label:r.name,value:initial[r.key]??yDefaults[r.key],
   options:r.choices.map(([value,label])=>({value,label}))}))
  rows.splice(2,0,{id:'flow',label:'缩放比例',value:initial.flow,min:25,max:100,step:5})
  if(config)rows.push({id:'boot',label:'跟随 YMCC 开机启动',value:config.fixed.steamscale.enabled})
  rows.push({id:'fileChoice',label:'文件选择',value:selection.value,options:[...lsFileChoices]},
   {id:'launchVersion',label:version,disabled:true},{id:'saveLossless',label:'应用'})
  return {rows,defaults:{...yDefaults,boot:false,fileChoice:'auto'},notice:(path?'当前游戏':'通用预设')+' · 画面预设仅用于新增 EXE，文件选择在下次启动时生效'+(config?'':' · 开机联动未确认'),
   async act(key,raw){
    check()
    if(key!=='saveLossless'||!raw||typeof raw!=='object'||Array.isArray(raw))throw Error()
    const input=raw as Record<string,unknown>
    const selected={...yDefaults}
    const unchanged=()=>owns()&&preset.current()&&selection.current()
    for(const row of yLosslessRows){
     const choice=row.choices.find(([value])=>value===input[row.key])
     if(!choice)throw Error()
     Object.assign(selected,{[row.key]:choice[0]})
    }
    if(typeof input.flow!=='number'||!Number.isInteger(input.flow)||input.flow<25||input.flow>100||input.flow%5||
       (config&&typeof input.boot!=='boolean'))throw Error()
    const choice=lsFileChoices.find(item=>item.value===input.fileChoice)
    if(!choice)throw Error()
    selected.flow=input.flow
    if(!unchanged())throw Error()
    const release=tryAcquireQuickAction('decky-y-settings')
    if(!release)throw Error()
    try{
     await applyYSettings(path,selected,config,typeof input.boot==='boolean'?input.boot:null,power,unchanged,signal,{
      initial,fileChanged:choice.value!==selection.value,saveFileChoice:()=>selection.save(choice.value),
     })
     return {notice:'已保存，文件选择在下次启动小黄鸭时生效'}
    }finally{release()}
   }}
 }
 if(pane==='capture'){
  const state=target?await menuTool('capture','recordState',{},peer).catch(()=>null):null
  const recording=state?.recording
  return {rows:[
   {id:'record',label:typeof recording!=='boolean'?'录像状态待确认':recording?'停止录制':'开始录制',disabled:!target||typeof recording!=='boolean'},
   {id:'shot',label:'截图 · 5 秒后',disabled:!target},
   {id:'folder',label:'打开截图文件夹'},{id:'settings',label:'录制设置'}
  ],async act(key){
   if(key==='folder'||key==='settings')await menuTool('capture',key,{},peer)
   else if((key==='record'||key==='shot')&&game&&target){
    check()
    await scheduleCapture(key,game,recording??null,peer)
   }else throw Error()
   return {close:true}
  }}
 }
 const readProfile=()=>loadGameCustomConfig('read-only',{requireReady:true,displayCurrent:current,signal})
 const apps=appSource(scope)
 const config=await readProfile().catch(()=>null)
 const items=apps.items
 return {rows:[
  {id:'switch',label:'切换程序'},{id:'desktop',label:'返回桌面'},
  {id:'download',label:'关屏下载'},
  {id:'close',label:'关闭游戏',disabled:!target},
  {id:'topology',label:'多显示器切换',options:topologyOptions},
  {id:'auto',label:'添加专属',value:config?.autoMemory?'auto':'manual',disabled:!config,
   options:[{value:'manual',label:'手动添加专属'},{value:'auto',label:'自动添加专属'}]},
  ...appRows(items,apps.offset)
 ],observe(refresh){
  if(items===undefined)void apps.ready.then(()=>{if(current())refresh()})
  return onGameCustomConfigChanged(next=>{
   if(!config||!!next.autoMemory!==!!config.autoMemory)refresh()
  })
 },async act(key,value){
  if(!current())throw Error()
  if((key==='appsPrev'||key==='appsNext')&&value===undefined){
   apps.offset+=key==='appsPrev'?-appsPerPage:appsPerPage
   return
  }
  if(key.startsWith('app:')&&value===undefined)return launchApp(scope,apps,key)
  if(key==='topology'){
   const mode=topologyOptions.find(item=>item.value===value)
   if(!mode)throw Error()
   if(await display.setTopology(mode.value)!==true)return {notice:'系统未确认接收切换请求'}
   if(current())refreshOpenDisplay()
   return {notice:'已请求切换：'+mode.label}
  }
  if(key==='switch')return switchPrograms(scope)
  if(key==='download' && value===undefined){
   const release=tryAcquireQuickAction('decky-screen-download')
   if(!release)throw Error()
   let dispatched=false
   try{
    const batch=captureTaskBatchPower(signal,undefined,{wire:power.wire,current})
    if(!await launchSteamAddon(SCREEN_DOWNLOAD_PATH,{userInitiated:true,power:batch,isCurrent:current,onNativeDispatch:()=>{dispatched=true}}))throw Error()
    return {close:true}
   }catch(error){
    if(dispatched)return {notice:'启动请求已发出，后续状态未确认'}
    throw error
   }finally{release()}
  }
  if(key==='desktop'){
   if(!await shell.returnDesktop(power))throw Error()
   return {close:true}
  }
  if(key==='auto'&&config&&(value==='manual'||value==='auto')){
   const fresh=await readProfile()
   if(!current()||generation!==getSettingsGeneration()||!!fresh.autoMemory!==!!config.autoMemory)throw Error()
   if(!!fresh.autoMemory===(value==='auto'))return
   await setGameCustomAutoMemory(value==='auto',generation,{...power,current})
   if(!!(await readProfile()).autoMemory!==(value==='auto'))throw Error()
   return
  }
  if(key!=='close')throw Error()
  const release=tryAcquireQuickAction('decky-game-control')
  if(!release)throw Error()
  try{
   if(!game||!target)throw Error()
   check()
   const batch=captureTaskBatchPower(signal,undefined,{wire:power.wire,current:owns})
   const result=await closeGame(game.pid,game.name,game.processCreated,game,batch,
    value==='steam-overlay'?menuPeer(peer):undefined)
   if(!result.ok)throw Error()
   void refreshPolicyGameStrict().catch(()=>{})
   return {close:true}
  }finally{release()}
 }}
}
