import {gamepadFeedback} from './api'
import {getSettingsGeneration,loadScopedSettings,saveSettingsSection} from './settingsRepository'
import type {MenuScope,MenuView} from './deckyMenuPage'

// Only an open controller panel asks the existing feedback owner. No samples,
// test pulse, lighting write, or new gain stage in the game's rumble path.
export async function projectRumbleMenu(scope:MenuScope):Promise<MenuView>{
 const {power,signal,current}=scope
 const generation=getSettingsGeneration()
 const check=()=>{
  if(!current()||signal.aborted||generation!==getSettingsGeneration())throw Error('FEEDBACK_CONTEXT_CHANGED')
 }
 check()
 const [caps,settings]=await Promise.all([
  gamepadFeedback.capabilities(power),loadScopedSettings({...power.wire,signal,check})
 ])
 check()
 const strength=settings.gamepad.feedback?.vibrationStrength
 const valid=Number.isInteger(strength)&&strength>=0&&strength<=100
 const enabled=valid&&caps.vibrationAvailable===true
 return {
  rows:valid?[{id:'strength',label:'震动强度',value:strength,min:0,max:100,step:1,disabled:!enabled}]:[],
  notice:!valid?'震动强度未确认':!enabled?'手柄震动暂不可用':'',
  async act(key,value){
   check()
   if(!enabled||key!=='strength'||typeof value!=='number'||!Number.isInteger(value)||value<0||value>100)throw Error()
   if(value===strength)return
   await saveSettingsSection('gamepad',{feedback:{vibrationStrength:value}},generation,{},doc=>{
    check()
    if(doc&&doc.gamepad.feedback?.vibrationStrength!==strength)throw Error('FEEDBACK_CHANGED')
   },power.wire)
  }
 }
}
