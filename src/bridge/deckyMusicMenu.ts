import {watch} from 'vue'
import * as music from './music'
import {fxSound} from './fxSound'
import {loadBootModes,saveBootModes} from './bootModes'
import {adoptBootGlobalModule,cloneBootValue} from './bootModeModel'
import {confirmSharedPowerPublication} from './powerLifecycleState'
import {getSettingsGeneration} from './settingsRepository'
import type {MenuRow,MenuScope,MenuView} from './deckyMenuPage'

// One observation per opening, not one per track or volume change. No audio
// element, playlist, file name list, path or boot document crosses into Steam.
async function observeBass(){
 const generation=getSettingsGeneration()
 const [state,boot]=await Promise.all([fxSound.read(),loadBootModes({overviewOnly:true}).catch(()=>null)])
 const preset=boot?.document.global.audioOptimization
 const startup=!boot||boot.document.unresolvedGlobal?.includes('audioOptimization')?undefined:preset?.enabled
 return {state,boot,generation,startup}
}
type Bass=Awaited<ReturnType<typeof observeBass>>
type Observation={value?:Bass|null;ready:Promise<void>}
const observations=new WeakMap<MenuScope,Observation>()
function bassSource(scope:MenuScope){
 const prior=observations.get(scope)
 if(prior&&(!prior.value||fxSound.observationCurrent(prior.value.state)&&prior.value.generation===getSettingsGeneration()))return prior
 // Never make the player or the native soundtrack wait on the boot store.
 const entry:Observation={ready:observeBass().then(value=>{entry.value=value},()=>{entry.value=null})}
 observations.set(scope,entry)
 return entry
}
async function setBass(scope:MenuScope,base:Bass,enabled:boolean){
 const {power,current}=scope
 const {state,boot,generation}=base
 const check=()=>{
  if(!current()||getSettingsGeneration()!==generation)throw Error()
 }
 const confirm=async()=>{check();if(!await confirmSharedPowerPublication(power))throw Error();check()}
 if(!boot||!state.known||!state.installed)throw Error()
 observations.delete(scope)
 await confirm()
 if(await fxSound.read()!==state||!fxSound.observationCurrent(state))throw Error()
 check()
 // Reuse the same native FxSound transaction as the original switch. A
 // failure or an indeterminate runtime change never becomes a boot grant.
 if(state.enabled!==enabled){
  const result=await fxSound.setEnabled(enabled,power.wire.powerScope[0],undefined,power)
  if(!result.ok||result.applicationPending||!result.state.known||result.state.enabled!==enabled)throw Error()
 }
 if(enabled===base.startup&&boot.document.global.audioOptimization.removed!==true)return
 try{
  await confirm()
  const source=boot.document,copy=cloneBootValue(source)
  adoptBootGlobalModule(copy,'audioOptimization',{...source.global.audioOptimization,enabled,removed:false})
  const saved=await saveBootModes(copy,source.revision,boot.initialSource,source,undefined,{...power.wire,check,confirm})
  if(saved.global.audioOptimization.enabled!==enabled||saved.global.audioOptimization.removed||
     saved.unresolvedGlobal?.includes('audioOptimization'))throw Error()
  window.dispatchEvent(new Event('boot-audio:committed'))
 }catch{return {notice:'当前音效已确认，开机设置未同步，请重新核对'}}
}

export async function projectMusicMenu(scope:MenuScope):Promise<MenuView>{
 const {current,signal}=scope
 const source=bassSource(scope)
 await music.initMusic()
 if(!current())throw Error()
 const bass=source.value
 const canEdit=!!bass?.boot&&bass.state.known&&bass.state.installed&&fxSound.observationCurrent(bass.state)
 const list=music.tracks.value,playing=music.playing.value,muted=music.muted.value
 const hasFolder=music.hasFolder.value,hasMusic=hasFolder&&list.length>0
 const title=music.currentName.value.split(/[\\/]/).pop()?.slice(0,128)
 const volume=Math.round(music.volume.value*100)
 const rows:MenuRow[]=[
  {id:'bass',label:'掌机专用低音强化',value:bass?.state.enabled===true,disabled:!canEdit}
 ]
 if(canEdit&&bass&&bass.startup!==bass.state.enabled)
  rows.push({id:'syncBass',label:bass.state.enabled?'同步为开机启动':'同步为开机不启动'})
 rows.push({id:'prev',label:'上一首',disabled:!hasMusic},
  {id:'play',label:playing?'暂停':'播放',disabled:!hasMusic},
  {id:'next',label:'下一首',disabled:!hasMusic},
  {id:'mode',label:'播放模式',value:music.mode.value,disabled:!hasMusic||music.modeSaving.value,
   options:[{value:'sequential',label:'顺序'},{value:'random',label:'随机'}]},
  {id:'mute',label:'音乐静音',value:muted},
  {id:'volume',label:'音乐音量',min:0,max:100,step:1,value:volume},
  {id:'folder',label:hasFolder?'更换音乐文件夹':'选择音乐文件夹'})
 if(hasFolder)rows.push({id:'rescan',label:'重新扫描'})
 return {rows,track:title||(hasFolder?(list.length?'未选择曲目':'暂无可播放曲目'):'尚未选择音乐文件夹'),
  notice:music.error.value?'音乐操作未完成，请在 YMCC 查看':bass===undefined?'正在读取低音强化…':!canEdit?'低音强化状态未确认':'',
  observe(refresh){
   const stop=watch([music.tracks,music.index,music.playing,music.mode,music.modeSaving,music.muted,
    music.volume,music.error,music.hasFolder],refresh)
   if(bass===undefined)void source.ready.then(()=>{if(current())refresh()})
   const changed=()=>{observations.delete(scope);refresh()}
   window.addEventListener('boot-audio:changed',changed)
   return ()=>{stop();window.removeEventListener('boot-audio:changed',changed)}
  },async act(key,value){
   if(!current())throw Error()
   if(key==='bass'||key==='syncBass'){
    if(!bass||!canEdit)throw Error()
    return setBass(scope,bass,key==='syncBass'?bass.state.enabled:value===true)
   }
   if(key==='folder'){await music.chooseFolder();return}
   if(key==='rescan'){if(!await music.scanFolder(signal))throw Error();return}
   if(key==='volume'){
    if(typeof value!=='number'||value===volume)return
    const permit=music.captureMusicWritePower()
    if(!permit||!await music.persistVolume(value/100,permit)||!permit.current())throw Error()
    music.setVolume(value/100,current()&&muted===music.muted.value)
    return
   }
   if(key==='mute'){if(music.muted.value!==value)music.toggleMute();return}
   if(!music.hasFolder.value||!hasMusic||list!==music.tracks.value)throw Error()
   switch(key){
    case 'play':if(playing!==music.playing.value)throw Error();music.togglePlay();return
    case 'prev':music.playPrev();return
    case 'next':music.playNext();return
    case 'mode':
     if((value!=='sequential'&&value!=='random')||(music.mode.value!==value&&!await music.setMode(value)))throw Error()
     return
    default:throw Error()
   }
  }}
}
