// Shared overview choices and readback semantics (no sensor acquisition).
import {CPU_ALERT_TEMPERATURES, HUD_LAYOUTS,type monitorStyle,type MonitorOutputPreferences} from './monitorHudModel'

// The display master is independent of HWiNFO and the stored appearance,
// template, crosshair and visibility condition. Never save the UI snapshot.
export function monitorMasterChange(enabled:boolean){
 return {
  matches:(p:MonitorOutputPreferences)=>p.enabled===enabled,
  update:(p:MonitorOutputPreferences)=>{p.enabled=enabled},
 }
}
export const pollingOptions = [
  {value:'slow',label:'慢:3000 ms',ms:3000}, {value:'medium',label:'中:1000 ms',ms:1000}, {value:'fast',label:'快:500 ms',ms:500},
] as const;
export type PollPreset = typeof pollingOptions[number]['value'];
export type HwSettings = { linked?: boolean; preset: PollPreset|'custom'; sensorSaving: boolean|null; sensorSavingAvailable: boolean; sensorCheckNeeded?: boolean; sensorPolicy?: string; cStateRows?: number; globalMs:number; runtimePeriodMs:number; monitorInputsConfirmed?: boolean };
export function confirmedHwSaving(state?:HwSettings): boolean|null {
  if (state?.sensorSavingAvailable!==true || state.sensorCheckNeeded) return null;
  if (!Number.isInteger(state.runtimePeriodMs) || state.runtimePeriodMs <= 0 || state.runtimePeriodMs !== state.globalMs) return null;
  return typeof state.sensorSaving === 'boolean' ? state.sensorSaving : null;
}
export const modes:{value:ReturnType<typeof monitorStyle>;label:string}[]=[{value:'desktop',label:'自定义监控'},{value:'retro',label:'RTSS复古'},{value:'steamOs',label:'SteamOS横板'}]
export const customLayouts=HUD_LAYOUTS.filter(v=>v.value!=='rtssClassic')
export const cpuLimits = [{value:0,label:'关闭'}, ...CPU_ALERT_TEMPERATURES.map(value => ({value,label:value+' °C'}))];
