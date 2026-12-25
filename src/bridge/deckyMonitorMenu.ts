import {invoke} from './ipc'
import {captureRtssOverlayPower} from './yeman'
import {confirmSharedPowerPublication} from './powerLifecycleState'
import {HUD_TEMPLATES,HUD_LANGUAGES,HUD_CROSSHAIRS,HUD_VISIBILITIES,GAMEPAD_MAPPING_APPEARANCES,GAMEPAD_MAPPING_SCALE,
 monitorEditorContext,monitorHudChoiceContext,switchMonitorHudTemplate,selectMonitorStyle,monitorStyle,setCpuAlert,
 type MonitorOutputPreferences as Prefs,type MonitorHudChoice} from './monitorHudModel'
import {monitorMasterChange,confirmedHwSaving,cpuLimits,customLayouts,modes,pollingOptions,type HwSettings} from './monitorOverview'
import {applySteamMonitorPosition,monitorOutputCoordinator,onMonitorOutputPreferencesChanged,
 readMonitorOutputPreferences,saveMonitorEditorChanges,saveMonitorHudChoice} from './monitorOutput'
import type {MenuRow,MenuScope,MenuView} from './deckyMenuPage'

// One passive status read per mounted owner, not per ordinary HUD edit.
// Only a hardware action or an explicit re-read invalidates it.
const hwViews=new WeakMap<MenuScope,HwSettings>()
async function hardware(scope:MenuScope,mode='status'){
 const state=await invoke<HwSettings>('monitor.hwinfo.manage',{mode,...scope.power.wire},{timeoutMs:8000,signal:scope.signal})
 if(!scope.current()||!await confirmSharedPowerPublication(scope.power)||!scope.current())throw Error()
 hwViews.set(scope,state)
 return state
}

async function hardwareAction(scope:MenuScope,hw:HwSettings|undefined,key:string,value:unknown){
 hwViews.delete(scope)
 if(key==='probe'){await hardware(scope,'probe-settings');return}
 if(!hw||!scope.current()||(!hw.linked&&key!=='link'))throw Error()
 const args=key==='link'?{mode:'set-link',enabled:value}:
  key==='period'?{mode:'apply-preset',pollPreset:value}:key==='eco'?{mode:'apply-saving',sensorSaving:value}:null
 if(!args)throw Error()
 const result=await invoke<{ok:boolean;linked?:boolean;stopConfirmed?:boolean;configurationConfirmed?:boolean;confirmedSensorSaving?:boolean|null}>(
  'monitor.hwinfo.manage',{...args,...scope.power.wire},{timeoutMs:110000})
 if(!result.ok||!scope.current())throw Error()
 if(key==='link'){
  if(result.linked!==value||(!value&&!result.stopConfirmed))throw Error()
 }else if(!result.configurationConfirmed||key==='eco'&&'confirmedSensorSaving' in result&&result.confirmedSensorSaving!==value)throw Error()
 const saved=await hardware(scope)
 if(key==='link'?saved.linked!==value:saved.monitorInputsConfirmed!==true||
    (key==='period'?saved.preset!==value||saved.globalMs!==saved.runtimePeriodMs:confirmedHwSaving(saved)!==value))throw Error()
}

// Values, choices and admission are produced in the main WebView. The plugin
// has neither its own monitor preferences nor a hardware/Steam settings client.
export async function projectMonitorMenu(scope:MenuScope):Promise<MenuView>{
 const p=await readMonitorOutputPreferences()
 const {current,power}=scope
 if(!current())throw Error()
 const ymcc=p.enabled&&p.output==='ymcc',mode=monitorStyle(p.ymcc.layout)
 const hw=ymcc?hwViews.get(scope)??await hardware(scope).catch(()=>undefined):undefined
 const rows:MenuRow[]=[{id:'master',label:'监控总开关',value:p.enabled}]
 if(ymcc){
  rows.push({id:'template',label:'监控模板',value:p.ymccTemplate??'A',options:HUD_TEMPLATES},
   {id:'style',label:'监控输出',value:mode,options:modes},
   mode!=='desktop'?{id:'scale',label:mode==='steamOs'?'横板大小':'复古模板大小',value:Math.round(p.ymcc.scale*100),min:20,max:120,step:5}:
    {id:'layout',label:'监控样式',value:p.ymcc.layout,options:customLayouts},
   {id:'visibility',label:'监控出现',value:p.ymccVisibility??'always',options:[{value:'off',label:'关闭'},...HUD_VISIBILITIES]},
   {id:'language',label:'监控语言',value:p.ymcc.language??'en',options:HUD_LANGUAGES},
   {id:'crosshair',label:'屏幕准星',value:p.ymcc.crosshair??'none',options:HUD_CROSSHAIRS},
   {id:'drag',label:'锁定拖动',value:!!p.ymcc.dragLocked},
   {id:'popup',label:'弹出提示',value:p.popupEnabled},
   {id:'mapping',label:'手柄映射',value:p.gamepadStatusEnabled})
  if(p.gamepadStatusEnabled)rows.push(
   {id:'mappingScale',label:'映射大小',value:p.gamepadStatusScale,...GAMEPAD_MAPPING_SCALE},
   {id:'appearance',label:'手柄映射外观',value:p.gamepadStatusAppearance,options:GAMEPAD_MAPPING_APPEARANCES})
  const preset=pollingOptions.find(o=>o.value===hw?.preset&&o.ms===hw.globalMs&&o.ms===hw.runtimePeriodMs)
  const eco=confirmedHwSaving(hw)
  rows.push(typeof hw?.linked==='boolean'?{id:'link',label:'监控数据',value:hw.linked}:{id:'probe',label:'重新检测监控数据'},
   {id:'period',label:'监控刷新率',value:preset?.value??'custom',disabled:!hw?.linked,
    options:preset?pollingOptions:[{value:'custom',label:hw?.runtimePeriodMs?hw.runtimePeriodMs+' ms':'未确认'},...pollingOptions]})
  if(eco!==null)rows.push({id:'eco',label:'监控节能',value:eco,disabled:!hw?.linked})
  else if(hw?.linked){
   rows.push({id:'probe',label:'监控节能 · 重新检测'})
   if(hw.sensorSavingAvailable)rows.push({id:'eco',label:'监控节能',value:'unknown',
    options:[{value:'unknown',label:'未确认'},{value:'on',label:'开启'},{value:'off',label:'关闭'}]})
  }else if(hw)rows.push({id:'eco',label:'监控节能',value:false,disabled:true})
  rows.push({id:'throttle',label:'降频通知',value:p.popupEnabled&&p.cpuThrottleAlert},
   {id:'temperature',label:'高温通知',value:p.popupEnabled&&p.cpuTemperatureAlert?p.cpuTemperatureLimit:0,options:cpuLimits})
 }
 rows.push({id:'provider',label:'监控来源',value:ymcc?'ymcc':'steam',
  options:[{value:'ymcc',label:'YMCC'},{value:'steam',label:'Steam'}]})
 return {rows,steam:!ymcc,observe:refresh=>onMonitorOutputPreferencesChanged(()=>refresh()),async act(key,value){
  if(!current())throw Error()
  if(['link','period','eco','probe'].includes(key)){
   if(value==='custom'||value==='unknown')return
   return hardwareAction(scope,hw,key,key==='eco'&&typeof value==='string'?value==='on':value)
  }
  const context=monitorEditorContext(p)
  const owner=captureRtssOverlayPower(scope.signal,{wire:power.wire,current})
  const receipt={...power.wire,check:owner.check}
  async function edit(update:(v:Prefs)=>void,matches:(v:Prefs)=>boolean){
   const {saved}=await saveMonitorEditorChanges(new Map([[key,{context,update,matches,
    admit:(v:Prefs)=>current()&&v.enabled===p.enabled&&
      (key!=='visibility'||v.ymccVisibility===p.ymccVisibility)&&
      (!['appearance','mappingScale'].includes(key)||v.gamepadStatusEnabled)}]]),receipt)
   if(!current()||!matches(saved))throw Error()
   return saved
  }
  const choice=(c:MonitorHudChoice)=>saveMonitorHudChoice(monitorHudChoiceContext(p),c,current,receipt)
  const apply=async(saved:Prefs)=>{
   const result=await monitorOutputCoordinator.applyScoped(saved,power,current)
   if(!current()||(!result.ok&&(saved.enabled||result.confirmedOff!=='ymcc')))throw Error()
  }
  if(key==='master'){
   // A master gesture edits exactly the YMCC flag, like the shortcut.
   // Do not require Steam settings IPC or activate another output on OFF.
   if(value===p.enabled)return
   const master=monitorMasterChange(value===true)
   await apply(await edit(master.update,master.matches))
   return
  }
  if(key==='provider'||key==='visibility'&&value==='off'){
   const enable=value==='ymcc'
   // Explicit switch only. Opening a page or changing a style cannot touch
   // Steam. Release the old output before enabling the selected one.
   const steam=async(position:number)=>{
    const ack=await applySteamMonitorPosition(position,Object.assign(async()=>current(),{startupPower:power}))
    if(!ack.confirmed||!current())throw Error()
   }
   if(enable)await steam(0)
   const saved=await edit(v=>{v.enabled=enable;if(enable){v.output='ymcc';v.ymccCarrier='desktop'}},
    v=>v.enabled===enable&&(!enable||v.output==='ymcc'))
   await apply(saved)
   if(key==='provider'&&value==='steam')await steam(saved.steamPosition||1)
   return
  }
  switch(key){
   case 'template':
    if(value==='A'||value==='B')await edit(v=>Object.assign(v,switchMonitorHudTemplate(v,value)),v=>v.ymccTemplate===value)
    break
   case 'style':if(value==='steamOs'||value==='retro'||value==='desktop')await edit(v=>selectMonitorStyle(v,value),v=>monitorStyle(v.ymcc.layout)===value);break
   case 'visibility':await choice({key,from:p.ymccVisibility??'always',value:HUD_VISIBILITIES.find(o=>o.value===value)!.value});break
   case 'language':await choice({key,value:HUD_LANGUAGES.find(o=>o.value===value)!.value});break
   case 'crosshair':await choice({key,value:HUD_CROSSHAIRS.find(o=>o.value===value)!.value});break
   case 'layout':await choice({key,value:customLayouts.find(o=>o.value===value)!.value});break
   case 'drag':await edit(v=>{v.ymcc.dragLocked=value===true;v.ymcc.dragRevision=Math.max((v.ymcc.dragRevision??0)+1,Date.now())},v=>v.ymcc.dragLocked===value);break
   case 'popup':await edit(v=>{v.popupEnabled=value===true},v=>v.popupEnabled===value);break
   case 'mapping':await edit(v=>{v.gamepadStatusEnabled=value===true},v=>v.gamepadStatusEnabled===value);break
   case 'mappingScale':await edit(v=>{v.gamepadStatusScale=Number(value)},v=>v.gamepadStatusScale===value);break
   case 'appearance':await edit(v=>{v.gamepadStatusAppearance=GAMEPAD_MAPPING_APPEARANCES.find(o=>o.value===value)!.value},v=>v.gamepadStatusAppearance===value);break
   case 'scale':await edit(v=>{v.ymcc.scale=Number(value)/100},v=>Math.round(v.ymcc.scale*100)===value);break
   case 'throttle':await edit(v=>setCpuAlert(v,'cpuThrottleAlert',value===true),v=>v.cpuThrottleAlert===value&&(!value||v.popupEnabled));break
   case 'temperature':await edit(v=>setCpuAlert(v,'cpuTemperatureAlert',value!==0,Number(value)),v=>v.cpuTemperatureAlert===(value!==0)&&(!value||v.popupEnabled&&v.cpuTemperatureLimit===value));break
   default:throw Error()
  }
 }}
}
